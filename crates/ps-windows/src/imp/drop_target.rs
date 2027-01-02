//! Files dragged from another program onto a native window.

use windows::core::implement;
use windows::Win32::Foundation::{HWND, POINTL};
use windows::Win32::System::Com::{IDataObject, DVASPECT_CONTENT, FORMATETC, TYMED_HGLOBAL};
use windows::Win32::System::Ole::{
    IDropTarget, IDropTarget_Impl, OleInitialize, RegisterDragDrop, ReleaseStgMedium, CF_HDROP, DROPEFFECT, DROPEFFECT_COPY, DROPEFFECT_NONE,
};
use windows::Win32::System::SystemServices::MODIFIERKEYS_FLAGS;
use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};

use crate::Drag;

const FILES: FORMATETC = FORMATETC { cfFormat: CF_HDROP.0, ptd: std::ptr::null_mut(), dwAspect: DVASPECT_CONTENT.0, lindex: -1, tymed: TYMED_HGLOBAL.0 as u32 };

#[implement(IDropTarget)]
struct Target {
    on: Box<dyn Fn(Drag) -> bool>,
    takes: std::cell::Cell<bool>,
}

fn files(data: &IDataObject) -> Vec<String> {
    unsafe {
        let Ok(mut medium) = data.GetData(&FILES) else { return Vec::new() };
        let list = HDROP(medium.u.hGlobal.0);
        let found = (0..DragQueryFileW(list, u32::MAX, None))
            .map(|at| {
                let mut name = vec![0; DragQueryFileW(list, at, None) as usize + 1];
                let length = DragQueryFileW(list, at, Some(&mut name)) as usize;
                String::from_utf16_lossy(&name[..length])
            })
            .collect();
        ReleaseStgMedium(&mut medium);
        found
    }
}

impl Target_Impl {
    fn answer(&self, effect: *mut DROPEFFECT) {
        if let Some(effect) = unsafe { effect.as_mut() } {
            *effect = if self.takes.get() && effect.contains(DROPEFFECT_COPY) { DROPEFFECT_COPY } else { DROPEFFECT_NONE };
        }
    }
}

impl IDropTarget_Impl for Target_Impl {
    fn DragEnter(&self, data: Option<&IDataObject>, _: MODIFIERKEYS_FLAGS, _: &POINTL, effect: *mut DROPEFFECT) -> windows::core::Result<()> {
        let files = data.map(files).unwrap_or_default();
        self.takes.set(!files.is_empty() && (self.on)(Drag::Enter(files)));
        self.answer(effect);
        Ok(())
    }

    fn DragOver(&self, _: MODIFIERKEYS_FLAGS, _: &POINTL, effect: *mut DROPEFFECT) -> windows::core::Result<()> {
        self.answer(effect);
        Ok(())
    }

    fn DragLeave(&self) -> windows::core::Result<()> {
        Ok(())
    }

    fn Drop(&self, data: Option<&IDataObject>, _: MODIFIERKEYS_FLAGS, _: &POINTL, effect: *mut DROPEFFECT) -> windows::core::Result<()> {
        if let Some(data) = data.filter(|_| self.takes.get()) {
            (self.on)(Drag::Drop(files(data)));
        }
        self.answer(effect);
        Ok(())
    }
}

pub(crate) fn accept_files(window: isize, on: impl Fn(Drag) -> bool + 'static) -> anyhow::Result<()> {
    let target: IDropTarget = Target { on: Box::new(on), takes: false.into() }.into();
    unsafe {
        OleInitialize(None)?;
        RegisterDragDrop(HWND(window as _), &target)?;
    }
    Ok(())
}
