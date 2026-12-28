//! The icon next to the clock and the menu that a right click opens.

use serde::Serialize;
use std::{
    sync::Mutex,
    time::{Duration, Instant},
};
use tauri::{
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder,
    Window,
};

/// The label of the menu's window.
pub const MENU: &str = "tray";
/// Until the menu has measured itself.
const FIRST_SIZE: (f64, f64) = (316.0, 480.0);

struct State {
    /// When the menu closed. A click on the icon first closes it and must not open it again.
    closed: Option<Instant>,
    click: PhysicalPosition<f64>,
    /// In logical pixels.
    size: (f64, f64),
}

struct Menu(Mutex<State>);

/// Sent to the menu each time it opens.
#[derive(Clone, Serialize)]
struct Opened {
    /// It hangs below the click, because the icon is at the top of the screen.
    below: bool,
    /// The height of the screen in logical pixels.
    room: f64,
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    app.manage(Menu(Mutex::new(State {
        closed: None,
        click: PhysicalPosition::default(),
        size: FIRST_SIZE,
    })));
    let main = &app.config().app.windows[0];
    let browser_args = main.additional_browser_args.as_deref().unwrap_or_default();
    WebviewWindowBuilder::new(app, MENU, WebviewUrl::default())
        // Windows that share their files have to start the browser in the same way.
        .additional_browser_args(browser_args)
        .title("Glowdesk menu")
        .inner_size(FIRST_SIZE.0, FIRST_SIZE.1)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .visible(false)
        .build()?;
    let icon = app.default_window_icon().expect("the icon is built in");
    TrayIconBuilder::new()
        .icon(icon.clone())
        .tooltip("Glowdesk")
        .on_tray_icon_event(|tray, event| {
            let TrayIconEvent::Click {
                button,
                button_state: MouseButtonState::Up,
                position,
                ..
            } = event
            else {
                return;
            };
            match button {
                MouseButton::Left => crate::show(tray.app_handle()),
                MouseButton::Right => {
                    let _ = open(tray.app_handle(), position);
                }
                _ => {}
            }
        })
        .build(app)?;
    Ok(())
}

/// Opens the menu at the click. Docks that replace the taskbar show the icon in their own place, so
/// the place that Windows reports for it can be far away.
fn open(app: &AppHandle, click: PhysicalPosition<f64>) -> tauri::Result<()> {
    {
        let state = app.state::<Menu>();
        let mut state = state.0.lock().unwrap();
        let reopening = |at: Instant| at.elapsed() < Duration::from_millis(250);
        if state.closed.is_some_and(reopening) {
            return Ok(());
        }
        state.click = click;
    }
    let menu = app.get_webview_window(MENU).expect("made at the start");
    if let Some(opened) = arrange(app)? {
        menu.emit_to(MENU, "opened", opened)?;
    }
    menu.show()?;
    menu.set_focus()
}

/// The menu tells how much space its contents need, in logical pixels.
#[tauri::command(async)]
pub fn fit_menu(width: f64, height: f64, app: AppHandle) -> Result<(), String> {
    app.state::<Menu>().0.lock().unwrap().size = (width, height);
    arrange(&app).map(drop).map_err(|error| error.to_string())
}

/// Gives the menu its size and its place at the last click.
fn arrange(app: &AppHandle) -> tauri::Result<Option<Opened>> {
    let (click, size) = {
        let state = app.state::<Menu>();
        let state = state.0.lock().unwrap();
        (state.click, state.size)
    };
    let screen = app
        .monitor_from_point(click.x, click.y)?
        .or(app.primary_monitor()?);
    let Some(screen) = screen else {
        return Ok(None);
    };
    let menu = app.get_webview_window(MENU).expect("made at the start");
    let (area, scale) = (screen.work_area(), screen.scale_factor());
    let corner = area.position.cast::<f64>();
    let room = area.size.cast::<f64>();
    let below = click.y < corner.y + room.height / 2.0;
    let width = (size.0 * scale).min(room.width);
    let height = (size.1 * scale).min(room.height);
    // The place goes first, because a move to another screen can change the size.
    menu.set_position(place(click, (corner, room), (width, height), below))?;
    menu.set_size(PhysicalSize::new(width.ceil(), height.ceil()))?;
    Ok(Some(Opened {
        below,
        room: room.height / scale,
    }))
}

/// Centers the menu on the click, above or below it, and keeps it on the screen.
fn place(
    click: PhysicalPosition<f64>,
    (corner, room): (PhysicalPosition<f64>, PhysicalSize<f64>),
    (width, height): (f64, f64),
    below: bool,
) -> PhysicalPosition<f64> {
    let y = if below { click.y } else { click.y - height };
    PhysicalPosition::new(
        (click.x - width / 2.0)
            .min(corner.x + room.width - width)
            .max(corner.x),
        y.min(corner.y + room.height - height).max(corner.y),
    )
}

pub fn hide(menu: &Window) {
    menu.state::<Menu>().0.lock().unwrap().closed = Some(Instant::now());
    let _ = menu.hide();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_menu_opens_at_the_click_and_stays_on_the_screen() {
        // A second screen to the left, with a taskbar of 40 pixels at the bottom.
        let area = (
            PhysicalPosition::new(-1920.0, 0.0),
            PhysicalSize::new(1920.0, 1040.0),
        );
        let at = |x, y, below| {
            let place = place(PhysicalPosition::new(x, y), area, (316.0, 620.0), below);
            (place.x, place.y)
        };
        assert_eq!(at(-900.0, 1000.0, false), (-1058.0, 380.0));
        assert_eq!(at(-5.0, 1060.0, false), (-316.0, 420.0));
        assert_eq!(at(-1915.0, 20.0, true), (-1920.0, 20.0));
    }
}
