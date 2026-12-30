//! Prints what the Quick Settings card reads while it is open, and how long that takes.
//! `mic` mutes and unmutes the microphone, `night` switches night light on and back.
fn main() {
    let read = || {
        let from = std::time::Instant::now();
        let line = format!(
            "mic {:?} audio {:?} wifi {:?} bt {:?} airplane {:?} night {:?} saver {} panel {:?}",
            ps_windows::get_mic_mute().ok(),
            ps_windows::audio_state().ok(),
            ps_windows::wifi_radio_state().ok().map(|s| s.enabled),
            ps_windows::bluetooth_radio_state().ok().map(|s| s.enabled),
            ps_windows::airplane_mode().ok(),
            ps_windows::night_light().ok(),
            ps_windows::energy_saver(),
            ps_windows::panel_brightness(),
        );
        println!("{line}  ({} ms)", from.elapsed().as_millis());
    };
    (0..3).for_each(|_| read());
    for what in std::env::args().skip(1) {
        let set = |on: bool| if what == "mic" { ps_windows::set_mic_mute(on) } else { ps_windows::set_night_light(on) };
        let was = if what == "mic" { ps_windows::get_mic_mute() } else { ps_windows::night_light() }.expect("supported");
        println!("{what}: {:?}", set(!was));
        std::thread::sleep(std::time::Duration::from_secs(2));
        read();
        println!("{what} back: {:?}", set(was));
        read();
    }
}
