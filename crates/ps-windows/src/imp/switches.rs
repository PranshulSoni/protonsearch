//! Airplane mode, night light and energy saver. Windows has no public way to change these, so
//! the first two go the way its own quick settings do; each says when a PC doesn't have it.

use std::sync::atomic::{AtomicI32, Ordering};
use std::sync::OnceLock;

use anyhow::{bail, Context};
use windows::core::{IUnknown, Interface, GUID, HRESULT};
use windows::Win32::Foundation::HANDLE;
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_LOCAL_SERVER};
use windows::Win32::System::Power::{
    GetSystemPowerStatus, PowerSettingRegisterNotification, DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS, POWERBROADCAST_SETTING,
    SYSTEM_POWER_STATUS,
};
use windows::Win32::UI::WindowsAndMessaging::DEVICE_NOTIFY_CALLBACK;
use winreg::enums::{RegType, HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE};
use winreg::{RegKey, RegValue};

use super::util::ComGuard;

/// Windows' radio manager, the switch behind its airplane mode button. Undocumented, unchanged
/// since Windows 8. After IUnknown: 3 IsRMSupported, 4 GetUIRadioInstances,
/// 5 GetSystemRadioState, 6 SetSystemRadioState, 7 Refresh, 8 OnHardwareSliderChange.
const CLSID_RADIO_MANAGER: GUID = GUID::from_u128(0x581333F6_28DB_41BE_BC7A_FF201F12F3F6);
const IID_RADIO_MANAGER: GUID = GUID::from_u128(0xDB3AFBFB_08E6_46C6_AA70_BF9A34C30AB7);

type Raw = *mut std::ffi::c_void;

fn with_radio_manager<T>(job: impl FnOnce(Raw, *const usize) -> anyhow::Result<T>) -> anyhow::Result<T> {
    let _com = ComGuard::new();
    unsafe {
        let unknown: IUnknown = CoCreateInstance(&CLSID_RADIO_MANAGER, None, CLSCTX_LOCAL_SERVER).context("radio manager")?;
        let mut manager: Raw = std::ptr::null_mut();
        (Interface::vtable(&unknown).QueryInterface)(unknown.as_raw(), &IID_RADIO_MANAGER, &mut manager)
            .ok()
            .context("radio manager interface")?;
        // Released with everything else when this goes.
        let _held = IUnknown::from_raw(manager);
        let vtable = *(manager as *const *const usize);
        let is_supported: unsafe extern "system" fn(Raw, *mut u32) -> HRESULT = std::mem::transmute(*vtable.add(3));
        let mut supported = 0u32;
        is_supported(manager, &mut supported).ok().context("radio manager support")?;
        if supported == 0 {
            bail!("This PC has no airplane mode.");
        }
        job(manager, vtable)
    }
}

/// True while airplane mode is on; an error on a PC without radios.
pub fn airplane_mode() -> anyhow::Result<bool> {
    with_radio_manager(|manager, vtable| unsafe {
        let get: unsafe extern "system" fn(Raw, *mut i32, *mut i32, *mut i32) -> HRESULT = std::mem::transmute(*vtable.add(5));
        let (mut radios_on, mut second, mut third) = (0, 0, 0);
        get(manager, &mut radios_on, &mut second, &mut third).ok().context("reading airplane mode")?;
        Ok(radios_on == 0)
    })
}

pub fn set_airplane_mode(on: bool) -> anyhow::Result<()> {
    with_radio_manager(|manager, vtable| unsafe {
        let set: unsafe extern "system" fn(Raw, i32) -> HRESULT = std::mem::transmute(*vtable.add(6));
        set(manager, i32::from(!on)).ok().context("changing airplane mode")
    })
}

const NIGHT_LIGHT: &str = r"Software\Microsoft\Windows\CurrentVersion\CloudStore\Store\DefaultAccount\Current\default$windows.data.bluelightreduction.bluelightreductionstate\windows.data.bluelightreduction.bluelightreductionstate";
/// Where the state says how long it is, and where the two bytes that mean "on" go.
const LENGTH: usize = 18;
const ON_MARK: usize = 23;

/// Whether this stored state means on; `None` for a shape we don't know, which is left alone.
fn night_light_on(state: &[u8]) -> Option<bool> {
    if state.len() < 40 || state[..4] != *b"CB\x01\x00" || state[19..23] != *b"CB\x01\x00" {
        return None;
    }
    match (state[LENGTH], &state[ON_MARK..ON_MARK + 2]) {
        (0x15, [0x10, 0x00]) => Some(true),
        (0x13, mark) if mark != [0x10, 0x00] => Some(false),
        _ => None,
    }
}

/// The same state, switched, and newer than before: Windows ignores one that isn't.
fn switched(state: &[u8], on: bool) -> Option<Vec<u8>> {
    let was = night_light_on(state)?;
    let mut next = state.to_vec();
    if was != on {
        if on {
            next.splice(ON_MARK..ON_MARK, [0x10, 0x00]);
        } else {
            next.drain(ON_MARK..ON_MARK + 2);
        }
        next[LENGTH] = if on { 0x15 } else { 0x13 };
        if let Some(byte) = next[10..15].iter_mut().find(|byte| **byte != 0xff) {
            *byte += 1;
        }
    }
    Some(next)
}

fn night_light_state() -> anyhow::Result<Vec<u8>> {
    let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(NIGHT_LIGHT, KEY_READ).context("night light was never used")?;
    Ok(key.get_raw_value("Data").context("night light state")?.bytes.into_owned())
}

/// An error on a PC where night light was never used, or keeps its state some other way.
pub fn night_light() -> anyhow::Result<bool> {
    night_light_on(&night_light_state()?).context("night light state isn't known")
}

pub fn set_night_light(on: bool) -> anyhow::Result<()> {
    let next = switched(&night_light_state()?, on).context("night light state isn't known")?;
    RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags(NIGHT_LIGHT, KEY_SET_VALUE)?
        .set_raw_value("Data", &RegValue { bytes: next.into(), vtype: RegType::REG_BINARY })
        .context("changing night light")
}

/// GUID_ENERGY_SAVER_STATUS (Windows 11 24H2 and later): 0 off, 1 on, 2 on with high savings.
const ENERGY_SAVER_STATUS: GUID = GUID::from_u128(0x550E8400_E29B_41D4_A716_446655440000);
static ENERGY_SAVER: AtomicI32 = AtomicI32::new(-1);

unsafe extern "system" fn energy_saver_changed(_context: *const std::ffi::c_void, _kind: u32, setting: *const std::ffi::c_void) -> u32 {
    let setting = setting as *const POWERBROADCAST_SETTING;
    if !setting.is_null() && (*setting).DataLength >= 4 {
        ENERGY_SAVER.store(std::ptr::addr_of!((*setting).Data).cast::<i32>().read_unaligned(), Ordering::Relaxed);
    }
    0
}

/// Windows lets no app switch energy saver, only see it.
pub fn energy_saver() -> bool {
    static WATCH: OnceLock<()> = OnceLock::new();
    WATCH.get_or_init(|| unsafe {
        // Both live as long as the app. Windows calls once straight away with the state now.
        let subscribe = Box::leak(Box::new(DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS {
            Callback: Some(energy_saver_changed),
            Context: std::ptr::null_mut(),
        }));
        let mut registration = std::ptr::null_mut();
        let _ = PowerSettingRegisterNotification(
            &ENERGY_SAVER_STATUS,
            DEVICE_NOTIFY_CALLBACK,
            HANDLE((subscribe as *mut DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS).cast()),
            &mut registration,
        );
    });
    match ENERGY_SAVER.load(Ordering::Relaxed) {
        // Before 24H2 it was battery saver.
        -1 => {
            let mut status = SYSTEM_POWER_STATUS::default();
            unsafe { GetSystemPowerStatus(&mut status) }.is_ok() && status.SystemStatusFlag == 1
        }
        state => state != 0,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// As Windows 11 stores it.
    const OFF: &[u8] = &[
        0x43, 0x42, 0x01, 0x00, 0x0a, 0x02, 0x01, 0x00, 0x2a, 0x06, 0xdc, 0x9a, 0xf4, 0xd8, 0x06, 0x2a, 0x2b, 0x0e, 0x13, 0x43, 0x42, 0x01,
        0x00, 0xd0, 0x0a, 0x02, 0xc6, 0x14, 0xd7, 0x8e, 0x95, 0xc3, 0xf5, 0xc2, 0xe2, 0xee, 0x01, 0x00, 0x00, 0x00, 0x00,
    ];

    #[test]
    fn night_light_switches_there_and_back_and_leaves_unknown_states_alone() {
        assert_eq!(night_light_on(OFF), Some(false));
        let on = switched(OFF, true).unwrap();
        assert_eq!((on.len(), night_light_on(&on)), (OFF.len() + 2, Some(true)));
        assert_eq!(on[10], OFF[10] + 1, "newer");
        let off = switched(&on, false).unwrap();
        assert_eq!((&off[15..], night_light_on(&off)), (&OFF[15..], Some(false)));
        assert_eq!(switched(OFF, false).unwrap(), OFF, "already so");
        let mut other = OFF.to_vec();
        other[LENGTH] = 0x17;
        assert!(switched(&other, true).is_none() && night_light_on(&OFF[..20]).is_none());
    }
}
