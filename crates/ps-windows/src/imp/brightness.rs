//! Monitor brightness: Dxva2 with a DDC/CI fallback for external monitors, and Windows'
//! own backlight control for a built-in screen, which doesn't answer those.
//! User-level, bounded, never blocks the UI; unsupported monitors get an honest
//! reason and the UI can fall back to Windows display settings.

use anyhow::anyhow;
use windows::core::w;
use windows::Win32::Devices::Display::{
    DestroyPhysicalMonitors, DisplayConfigGetDeviceInfo, GetDisplayConfigBufferSizes, GetMonitorBrightness,
    GetNumberOfPhysicalMonitorsFromHMONITOR, GetPhysicalMonitorsFromHMONITOR, GetVCPFeatureAndVCPFeatureReply,
    QueryDisplayConfig, SetMonitorBrightness, SetVCPFeature, DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,
    DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME, DISPLAYCONFIG_DEVICE_INFO_HEADER, DISPLAYCONFIG_MODE_INFO,
    DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DISPLAYPORT_EMBEDDED, DISPLAYCONFIG_OUTPUT_TECHNOLOGY_INTERNAL,
    DISPLAYCONFIG_OUTPUT_TECHNOLOGY_LVDS, DISPLAYCONFIG_OUTPUT_TECHNOLOGY_UDI_EMBEDDED, DISPLAYCONFIG_PATH_INFO,
    DISPLAYCONFIG_SOURCE_DEVICE_NAME, DISPLAYCONFIG_TARGET_DEVICE_NAME, DISPLAY_BRIGHTNESS,
    IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS, IOCTL_VIDEO_QUERY_SUPPORTED_BRIGHTNESS,
    IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS, MC_VCP_CODE_TYPE, PHYSICAL_MONITOR, QDC_ONLY_ACTIVE_PATHS,
};
use windows::Win32::Foundation::{CloseHandle, BOOL, GENERIC_READ, GENERIC_WRITE, HANDLE, LPARAM, RECT};
use windows::Win32::Graphics::Gdi::{EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFOEXW};
use windows::Win32::Storage::FileSystem::{CreateFileW, FILE_FLAGS_AND_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE, OPEN_EXISTING};
use windows::Win32::System::IO::DeviceIoControl;

use crate::{BrightnessMethod, BrightnessMonitorInfo};

const VCP_BRIGHTNESS: u8 = 0x10;

struct PhysicalMonitor {
    handle: HANDLE,
    description: String,
}

impl Drop for PhysicalMonitor {
    fn drop(&mut self) {
        let array = [PHYSICAL_MONITOR {
            hPhysicalMonitor: self.handle,
            szPhysicalMonitorDescription: [0; 128],
        }];
        unsafe {
            let _ = DestroyPhysicalMonitors(&array);
        }
    }
}

unsafe extern "system" fn enum_monitor(monitor: HMONITOR, _hdc: HDC, _rect: *mut RECT, data: LPARAM) -> BOOL {
    let monitors = &mut *(data.0 as *mut Vec<HMONITOR>);
    monitors.push(monitor);
    BOOL(1)
}

fn enumerate_monitors() -> Vec<HMONITOR> {
    let mut monitors: Vec<HMONITOR> = Vec::new();
    unsafe {
        let _ = EnumDisplayMonitors(
            None,
            None,
            Some(enum_monitor),
            LPARAM(&mut monitors as *mut _ as isize),
        );
    }
    monitors
}

fn physical_monitors(monitor: HMONITOR) -> Vec<PhysicalMonitor> {
    let mut count = 0u32;
    if unsafe { GetNumberOfPhysicalMonitorsFromHMONITOR(monitor, &mut count) }.is_err() || count == 0 {
        return Vec::new();
    }
    let mut array: Vec<PHYSICAL_MONITOR> = (0..count)
        .map(|_| PHYSICAL_MONITOR {
            hPhysicalMonitor: HANDLE::default(),
            szPhysicalMonitorDescription: [0; 128],
        })
        .collect();
    if unsafe { GetPhysicalMonitorsFromHMONITOR(monitor, &mut array) }.is_err() {
        return Vec::new();
    }
    array
        .into_iter()
        .map(|monitor| {
            let description = monitor.szPhysicalMonitorDescription;
            PhysicalMonitor {
                handle: monitor.hPhysicalMonitor,
                description: text(&description),
            }
        })
        .collect()
}

/// Windows' backlight control; it always means the built-in screen.
fn backlight(code: u32, input: &[u8], output: &mut [u8]) -> Option<usize> {
    let mut length = 0u32;
    unsafe {
        let access = (GENERIC_READ | GENERIC_WRITE).0;
        let share = FILE_SHARE_READ | FILE_SHARE_WRITE;
        let device = CreateFileW(w!("\\\\.\\LCD"), access, share, None, OPEN_EXISTING, FILE_FLAGS_AND_ATTRIBUTES(0), None).ok()?;
        let input = (!input.is_empty()).then_some((input.as_ptr().cast(), input.len() as u32)).unzip();
        let answer = DeviceIoControl(device, code, input.0, input.1.unwrap_or(0), Some(output.as_mut_ptr().cast()), output.len() as u32, Some(&mut length), None);
        let _ = CloseHandle(device);
        answer.ok()?;
    }
    Some(length as usize)
}

fn panel_reading() -> Option<MonitorReading> {
    let mut answer = [0u8; std::mem::size_of::<DISPLAY_BRIGHTNESS>()];
    // Policy (1: plugged in, 2: on battery), then the level for each.
    if backlight(IOCTL_VIDEO_QUERY_DISPLAY_BRIGHTNESS, &[], &mut answer)? < answer.len() {
        return None;
    }
    let current = if answer[0] == 2 { answer[2] } else { answer[1] };
    Some(MonitorReading { current: current.min(100), minimum: 0, maximum: 100, method: BrightnessMethod::Panel })
}

/// The built-in screen's level alone; other monitors take long to answer.
pub fn panel_brightness() -> Option<u8> {
    panel_reading().map(|reading| reading.current)
}

/// The level the panel has that is closest to `percent`: some have only a few.
fn nearest_level(levels: &[u8], percent: u8) -> u8 {
    levels.iter().copied().min_by_key(|level| level.abs_diff(percent)).unwrap_or(percent)
}

fn set_panel(percent: u8) -> bool {
    let mut levels = [0u8; 256];
    let count = backlight(IOCTL_VIDEO_QUERY_SUPPORTED_BRIGHTNESS, &[], &mut levels).unwrap_or(0);
    let level = nearest_level(&levels[..count.min(levels.len())], percent);
    // 3: both plugged in and on battery.
    backlight(IOCTL_VIDEO_SET_DISPLAY_BRIGHTNESS, &[3, level, level], &mut []).is_some()
}

fn text(units: &[u16]) -> String {
    let end = units.iter().position(|unit| *unit == 0).unwrap_or(units.len());
    String::from_utf16_lossy(&units[..end])
}

/// Every screen in use: the display it shows (`\\.\DISPLAY1`), its own name, and whether it is built in.
fn targets() -> Vec<(String, String, bool)> {
    let (mut path_count, mut mode_count) = (0u32, 0u32);
    if unsafe { GetDisplayConfigBufferSizes(QDC_ONLY_ACTIVE_PATHS, &mut path_count, &mut mode_count) }.is_err() {
        return Vec::new();
    }
    let mut paths = vec![DISPLAYCONFIG_PATH_INFO::default(); path_count as usize];
    let mut modes = vec![DISPLAYCONFIG_MODE_INFO::default(); mode_count as usize];
    if unsafe { QueryDisplayConfig(QDC_ONLY_ACTIVE_PATHS, &mut path_count, paths.as_mut_ptr(), &mut mode_count, modes.as_mut_ptr(), None) }.is_err() {
        return Vec::new();
    }
    paths.truncate(path_count as usize);
    paths
        .iter()
        .filter_map(|path| {
            let mut source = DISPLAYCONFIG_SOURCE_DEVICE_NAME {
                header: DISPLAYCONFIG_DEVICE_INFO_HEADER {
                    r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,
                    size: std::mem::size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32,
                    adapterId: path.sourceInfo.adapterId,
                    id: path.sourceInfo.id,
                },
                ..Default::default()
            };
            let mut target = DISPLAYCONFIG_TARGET_DEVICE_NAME {
                header: DISPLAYCONFIG_DEVICE_INFO_HEADER {
                    r#type: DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME,
                    size: std::mem::size_of::<DISPLAYCONFIG_TARGET_DEVICE_NAME>() as u32,
                    adapterId: path.targetInfo.adapterId,
                    id: path.targetInfo.id,
                },
                ..Default::default()
            };
            let named = unsafe { DisplayConfigGetDeviceInfo(&mut source.header) == 0 && DisplayConfigGetDeviceInfo(&mut target.header) == 0 };
            let built_in = [
                DISPLAYCONFIG_OUTPUT_TECHNOLOGY_INTERNAL,
                DISPLAYCONFIG_OUTPUT_TECHNOLOGY_DISPLAYPORT_EMBEDDED,
                DISPLAYCONFIG_OUTPUT_TECHNOLOGY_LVDS,
                DISPLAYCONFIG_OUTPUT_TECHNOLOGY_UDI_EMBEDDED,
            ]
            .contains(&target.outputTechnology);
            named.then(|| (text(&source.viewGdiDeviceName), text(&target.monitorFriendlyDeviceName), built_in))
        })
        .collect()
}

enum Control {
    Panel,
    External(PhysicalMonitor),
}

struct Screen {
    name: String,
    control: Control,
    reading: MonitorReading,
}

/// The screens whose brightness can change, the main one first.
fn screens() -> Vec<Screen> {
    const PRIMARY: u32 = 1;
    let targets = targets();
    let mut screens = Vec::new();
    for monitor in enumerate_monitors() {
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
        let _ = unsafe { GetMonitorInfoW(monitor, std::ptr::addr_of_mut!(info).cast()) };
        let device = text(&info.szDevice);
        let primary = info.monitorInfo.dwFlags & PRIMARY != 0;
        // More than one when they mirror each other.
        let (built_in, external): (Vec<_>, Vec<_>) = targets.iter().filter(|target| target.0 == device).partition(|target| target.2);
        if !built_in.is_empty() {
            if let Some(reading) = panel_reading() {
                screens.push((primary, Screen { name: "Built-in".into(), control: Control::Panel, reading }));
                if external.is_empty() {
                    continue;
                }
            }
        }
        for physical in physical_monitors(monitor) {
            let Some(reading) = reading(&physical) else { continue };
            let name = match external.as_slice() {
                [only] if !only.1.is_empty() => only.1.clone(),
                _ => physical.description.clone(),
            };
            screens.push((primary, Screen { name, control: Control::External(physical), reading }));
        }
    }
    screens.sort_by_key(|(primary, _)| !primary);
    let mut screens: Vec<Screen> = screens.into_iter().map(|(_, screen)| screen).collect();
    let names = number_twins(screens.iter().map(|screen| screen.name.clone()).collect());
    screens.iter_mut().zip(names).for_each(|(screen, name)| screen.name = name);
    screens
}

/// Two of the same monitor become "DELL 1" and "DELL 2".
fn number_twins(names: Vec<String>) -> Vec<String> {
    let same = |name: &String, list: &[String]| list.iter().filter(|other| *other == name).count();
    names
        .iter()
        .enumerate()
        .map(|(index, name)| if same(name, &names) > 1 { format!("{name} {}", same(name, &names[..=index])) } else { name.clone() })
        .collect()
}

struct MonitorReading {
    current: u8,
    minimum: u32,
    maximum: u32,
    method: BrightnessMethod,
}

fn normalize(current: u32, minimum: u32, maximum: u32) -> u8 {
    let span = maximum.saturating_sub(minimum).max(1);
    (((current.saturating_sub(minimum)) as f64 / span as f64) * 100.0)
        .round()
        .min(100.0) as u8
}

fn dxva2_reading(monitor: &PhysicalMonitor) -> Option<MonitorReading> {
    let mut minimum = 0u32;
    let mut current = 0u32;
    let mut maximum = 0u32;
    let ok = unsafe { GetMonitorBrightness(monitor.handle, &mut minimum, &mut current, &mut maximum) };
    if ok == 0 || maximum == 0 {
        return None;
    }
    Some(MonitorReading {
        current: normalize(current, minimum, maximum),
        minimum,
        maximum,
        method: BrightnessMethod::Dxva2,
    })
}

/// DDC/CI fallback via VCP code 0x10 (brightness) for external monitors.
fn ddc_reading(monitor: &PhysicalMonitor) -> Option<MonitorReading> {
    let mut code_type = MC_VCP_CODE_TYPE::default();
    let mut current = 0u32;
    let mut maximum = 0u32;
    let ok = unsafe {
        GetVCPFeatureAndVCPFeatureReply(
            monitor.handle,
            VCP_BRIGHTNESS,
            Some(&mut code_type),
            &mut current,
            Some(&mut maximum),
        )
    };
    if ok == 0 || maximum == 0 {
        return None;
    }
    Some(MonitorReading {
        current: normalize(current, 0, maximum),
        minimum: 0,
        maximum,
        method: BrightnessMethod::DdcCi,
    })
}

fn reading(monitor: &PhysicalMonitor) -> Option<MonitorReading> {
    dxva2_reading(monitor).or_else(|| ddc_reading(monitor))
}

/// True when at least one monitor exposes brightness control.
pub fn supported() -> bool {
    !screens().is_empty()
}

/// Names of the monitors that expose brightness control.
pub fn monitors() -> Vec<String> {
    screens().into_iter().map(|screen| screen.name).collect()
}

/// Per-monitor brightness details (current value + control method), the main one first.
pub fn list_monitors() -> Vec<BrightnessMonitorInfo> {
    screens()
        .into_iter()
        .enumerate()
        .map(|(index, screen)| BrightnessMonitorInfo {
            index,
            name: screen.name,
            current: screen.reading.current,
            minimum: screen.reading.minimum,
            maximum: screen.reading.maximum,
            method: screen.reading.method,
        })
        .collect()
}

/// Current brightness (0..=100) of the main monitor, or the first one that can change.
pub fn get_brightness() -> anyhow::Result<u8> {
    screens()
        .first()
        .map(|screen| screen.reading.current)
        .ok_or_else(|| anyhow!("no monitor exposes brightness control on this host"))
}

/// Set brightness (0..=100) on the monitor with this index in `list_monitors`, or on every one.
pub fn set_brightness(percent: u8, monitor: Option<usize>) -> anyhow::Result<()> {
    let percent = percent.min(100);
    let mut changed = 0usize;
    let mut last_error = None;
    for (index, screen) in screens().iter().enumerate() {
        if monitor.is_some_and(|only| only != index) {
            continue;
        }
        let MonitorReading { minimum, maximum, method, .. } = screen.reading;
        let target = minimum + (maximum.saturating_sub(minimum) as f64 * percent as f64 / 100.0).round() as u32;
        let ok = match &screen.control {
            Control::Panel => set_panel(percent),
            Control::External(physical) if method == BrightnessMethod::DdcCi => {
                (unsafe { SetVCPFeature(physical.handle, VCP_BRIGHTNESS, target) }) != 0
            }
            Control::External(physical) => (unsafe { SetMonitorBrightness(physical.handle, target) }) != 0,
        };
        if ok {
            changed += 1;
        } else {
            last_error = Some(anyhow!("could not change brightness for {} ({method:?})", screen.name));
        }
    }
    if changed > 0 {
        Ok(())
    } else {
        Err(last_error.unwrap_or_else(|| anyhow!("no monitor exposes brightness control")))
    }
}

#[cfg(test)]
mod tests {
    use super::{nearest_level, number_twins};

    #[test]
    fn a_panel_with_few_levels_gets_its_nearest() {
        assert_eq!(nearest_level(&[0, 25, 50, 75, 100], 60), 50);
        assert_eq!(nearest_level(&[], 60), 60);
    }

    #[test]
    fn two_of_the_same_monitor_can_be_told_apart() {
        assert_eq!(number_twins(["DELL", "Built-in", "DELL"].map(String::from).to_vec()), ["DELL 1", "Built-in", "DELL 2"]);
    }
}
