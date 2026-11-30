//! Tamanho da janela principal, separado das sessões Modbus.

use std::{
    fs, io,
    path::{Path, PathBuf},
};

use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, RunEvent, WebviewWindow,
    WindowEvent,
};

const MAIN: &str = "main";
const FILE: &str = "window-size";
type Size = LogicalSize<u32>;

fn load(path: &Path) -> Option<Size> {
    let text = match fs::read_to_string(path) {
        Ok(text) => text,
        Err(err) => {
            if err.kind() != io::ErrorKind::NotFound {
                log::warn!("Could not read {}: {err}", path.display());
            }
            return None;
        }
    };
    let (width, height) = text.trim().split_once('x')?;
    Some(Size::new(width.parse().ok()?, height.parse().ok()?))
}

fn save(path: &Path, size: Size) -> io::Result<()> {
    fs::create_dir_all(path.parent().expect("window size file has a parent"))?;
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, format!("{}x{}\n", size.width, size.height))?;
    fs::rename(tmp, path)
}

// O limite e a posição se referem à janela inteira, não só à área da webview.
fn fit_axis(wanted: u32, minimum: u32, available: u32, frame: u32) -> (u32, u32) {
    let size = wanted.min(available.saturating_sub(frame)).max(minimum);
    let offset = available.saturating_sub(size.saturating_add(frame)) / 2;
    (size, offset)
}

fn fit(window: &WebviewWindow, wanted: Size, minimum: Size) -> tauri::Result<Size> {
    let wanted = Size::new(
        wanted.width.max(minimum.width),
        wanted.height.max(minimum.height),
    );
    let Some(monitor) = window.current_monitor()?.or(window.primary_monitor()?) else {
        window.set_size(wanted)?;
        return Ok(wanted);
    };
    let scale = monitor.scale_factor();
    let wanted = wanted.to_physical::<u32>(scale);
    let minimum = minimum.to_physical::<u32>(scale);
    let area = monitor.work_area();
    let inner = window.inner_size()?;
    let outer = window.outer_size()?;
    let (width, x) = fit_axis(
        wanted.width,
        minimum.width,
        area.size.width,
        outer.width.saturating_sub(inner.width),
    );
    let (height, y) = fit_axis(
        wanted.height,
        minimum.height,
        area.size.height,
        outer.height.saturating_sub(inner.height),
    );
    let size = PhysicalSize::new(width, height);
    window.set_size(size)?;
    if let Err(err) = window.set_position(PhysicalPosition::new(
        area.position.x + x as i32,
        area.position.y + y as i32,
    )) {
        log::warn!("Could not position the window: {err}");
    }
    Ok(size.to_logical(scale))
}

fn normal_size(window: &WebviewWindow) -> Option<Size> {
    if window.is_maximized().ok()? || window.is_fullscreen().ok()? || window.is_minimized().ok()? {
        return None;
    }
    let size = window.inner_size().ok()?;
    (size.width != 0 && size.height != 0).then_some(size.to_logical(window.scale_factor().ok()?))
}

struct WindowSize {
    path: PathBuf,
    opened: Size,
    last: Size,
}

impl WindowSize {
    fn open(app: &AppHandle, window: &WebviewWindow) -> Option<Self> {
        let config = app.config().app.windows.iter().find(|w| w.label == MAIN)?;
        let default = LogicalSize::new(config.width, config.height).cast();
        let minimum = LogicalSize::new(
            config.min_width.unwrap_or(0.0),
            config.min_height.unwrap_or(0.0),
        )
        .cast();
        let path = app.path().app_config_dir().ok().map(|dir| dir.join(FILE));
        let wanted = path.as_deref().and_then(load).unwrap_or(default);
        let opened = fit(window, wanted, minimum).unwrap_or_else(|err| {
            log::warn!("Could not fit the window to the screen: {err}");
            normal_size(window).unwrap_or(default)
        });
        Some(Self {
            path: path?,
            opened,
            last: opened,
        })
    }

    fn remember(&mut self, window: &WebviewWindow) {
        if let Some(size) = normal_size(window) {
            self.last = size;
        }
    }

    fn persist(&self) -> io::Result<()> {
        // Abrir por um dia num monitor menor não deve apagar a preferência salva.
        if self.last != self.opened {
            save(&self.path, self.last)?;
        }
        Ok(())
    }
}

pub fn events() -> impl FnMut(&AppHandle, RunEvent) {
    let mut size = None::<WindowSize>;
    move |app, event| match event {
        RunEvent::Ready => {
            if let Some(window) = app.get_webview_window(MAIN) {
                size = WindowSize::open(app, &window);
                if let Err(err) = window.show() {
                    log::error!("Could not show the window: {err}");
                }
            }
        }
        RunEvent::WindowEvent {
            label,
            event: WindowEvent::Resized(_) | WindowEvent::CloseRequested { .. },
            ..
        } if label == MAIN => {
            if let (Some(size), Some(window)) = (&mut size, app.get_webview_window(MAIN)) {
                size.remember(&window);
            }
        }
        RunEvent::Exit => {
            if let Some(size) = &mut size {
                if let Some(window) = app.get_webview_window(MAIN) {
                    size.remember(&window);
                }
                if let Err(err) = size.persist() {
                    log::warn!("Could not write {}: {err}", size.path.display());
                }
            }
        }
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fits_each_dimension_to_the_screen_without_breaking_the_minimum() {
        assert_eq!(fit_axis(1200, 900, 900, 0), (900, 0));
        assert_eq!(fit_axis(1200, 900, 800, 0), (900, 0));
        assert_eq!(fit_axis(820, 640, 720, 32), (688, 0));
        assert_eq!(fit_axis(820, 640, 1100, 32), (820, 124));
        assert_eq!(fit_axis(0, 640, 1100, 32), (640, 214));
        assert_eq!(fit_axis(2400, 1800, 2000, 0), (2000, 0));
    }

    #[test]
    fn saves_a_resize_but_does_not_save_an_automatic_shrink() {
        let dir =
            std::env::temp_dir().join(format!("rsmodmaster-window-test-{}", std::process::id()));
        let path = dir.join(FILE);
        let preferred = Size::new(1350, 900);
        let fitted = Size::new(900, 700);
        let mut size = WindowSize {
            path,
            opened: preferred,
            last: fitted,
        };
        assert_ne!(load(&size.path), Some(fitted));
        size.persist().unwrap();
        assert_eq!(load(&size.path), Some(fitted));

        size.opened = fitted;
        size.last = preferred;
        size.persist().unwrap();
        size.opened = fitted;
        size.last = fitted;
        size.persist().unwrap();
        assert_eq!(load(&size.path), Some(preferred));
        fs::remove_dir_all(dir).unwrap();
    }
}
