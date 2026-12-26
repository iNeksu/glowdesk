//! Plays effects that Glowdesk makes itself, by sending a light one look after another.
//! The interface keeps the queue filled, this thread keeps the time.

use crate::Update;
use serde::Deserialize;
use std::{
    collections::VecDeque,
    sync::mpsc::{self, Receiver, RecvTimeoutError, SendError, Sender, TryRecvError},
    thread::{self, JoinHandle},
    time::{Duration, Instant},
};

/// Ask for more frames when less than this is left.
const LOW: Duration = Duration::from_secs(4);
/// Channels can wake up this late on Windows. `thread::sleep` is precise.
const COARSE: Duration = Duration::from_millis(30);

/// A look and how long it lasts.
#[derive(Debug, Clone, Deserialize)]
pub struct Frame {
    light: Update,
    ms: u32,
}

impl Frame {
    fn time(&self) -> Duration {
        Duration::from_millis(self.ms.max(20) as u64)
    }
}

pub struct Frames {
    pub list: Vec<Frame>,
    /// Play these after the ones that are waiting, not instead of them.
    pub append: bool,
}

pub struct Player {
    frames: Sender<Frames>,
    thread: JoinHandle<()>,
}

impl Player {
    /// Plays until `write` returns false or the player stops. Holds the last look when frames run out.
    pub fn start(
        frames: Vec<Frame>,
        write: impl FnMut(&Update) -> bool + Send + 'static,
        refill: impl Fn() + Send + 'static,
    ) -> Self {
        let (sender, receiver) = mpsc::channel();
        let thread = thread::spawn(move || play(frames.into(), receiver, write, refill));
        Self {
            frames: sender,
            thread,
        }
    }

    /// Gives the frames back if playing has ended.
    pub fn send(&self, frames: Frames) -> Result<(), Vec<Frame>> {
        self.frames
            .send(frames)
            .map_err(|SendError(frames)| frames.list)
    }

    /// Returns after the last write, so a late frame cannot override what comes next.
    pub fn stop(self) {
        drop(self.frames);
        let _ = self.thread.join();
    }
}

fn play(
    mut queue: VecDeque<Frame>,
    incoming: Receiver<Frames>,
    mut write: impl FnMut(&Update) -> bool,
    refill: impl Fn(),
) {
    let mut on = Some(true);
    let mut brightness = None;
    let mut asked = false;
    let mut due = Instant::now();
    loop {
        let ran_out = queue.is_empty();
        if let Some(frame) = queue.pop_front() {
            let mut update = Update {
                on: on.take(),
                ..frame.light.clone()
            };
            // A strip takes brightness as a separate, slow command.
            if update.brightness == brightness {
                update.brightness = None;
            } else {
                brightness = update.brightness;
            }
            if !write(&update) {
                return;
            }
            due = Instant::now().max(due + frame.time());
        } else {
            due = Instant::now() + LOW;
        }
        if !asked && queue.iter().map(Frame::time).sum::<Duration>() < LOW {
            asked = true;
            refill();
        }
        loop {
            let left = due.saturating_duration_since(Instant::now());
            let message = if left > COARSE * 2 {
                incoming.recv_timeout(left - COARSE)
            } else {
                incoming.try_recv().map_err(|error| match error {
                    TryRecvError::Empty => RecvTimeoutError::Timeout,
                    TryRecvError::Disconnected => RecvTimeoutError::Disconnected,
                })
            };
            match message {
                Ok(Frames { list, append }) => {
                    asked = false;
                    if !append {
                        queue.clear();
                        brightness = None;
                    }
                    queue.extend(list);
                    if !append || ran_out {
                        due = Instant::now();
                        break;
                    }
                }
                Err(RecvTimeoutError::Disconnected) => return,
                Err(RecvTimeoutError::Timeout) if left.is_zero() => break,
                Err(RecvTimeoutError::Timeout) if left <= COARSE * 2 => {
                    thread::sleep(left.min(COARSE / 3))
                }
                Err(RecvTimeoutError::Timeout) => {}
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(red: u8, brightness: u8, ms: u32) -> Frame {
        Frame {
            light: Update {
                rgb: Some([red, 0, 0]),
                brightness: Some(brightness),
                ..Default::default()
            },
            ms,
        }
    }

    #[test]
    fn sends_brightness_only_when_it_changes() {
        let (sender, sent) = mpsc::channel();
        let frames = vec![frame(1, 50, 20), frame(2, 50, 20), frame(3, 90, 20)];
        let player = Player::start(
            frames,
            move |update| sender.send(update.clone()).is_ok(),
            || {},
        );
        let seen: Vec<_> = sent
            .iter()
            .take(3)
            .map(|u| (u.on, u.rgb.unwrap()[0], u.brightness))
            .collect();
        assert_eq!(
            seen,
            [
                (Some(true), 1, Some(50)),
                (None, 2, None),
                (None, 3, Some(90))
            ]
        );
        player.stop();
    }

    #[test]
    fn asks_for_more_and_plays_it_in_order() {
        let (sender, sent) = mpsc::channel();
        let (ask, asked) = mpsc::channel();
        let player = Player::start(
            vec![frame(1, 50, 40)],
            move |u| sender.send(u.rgb).is_ok(),
            move || ask.send(()).unwrap(),
        );
        asked.recv_timeout(Duration::from_secs(1)).unwrap();
        player
            .send(Frames {
                list: vec![frame(2, 50, 20), frame(3, 50, 20)],
                append: true,
            })
            .unwrap();
        let seen: Vec<_> = sent.iter().take(3).map(|rgb| rgb.unwrap()[0]).collect();
        assert_eq!(seen, [1, 2, 3]);
        player.stop();
    }

    #[test]
    fn more_frames_do_not_cut_a_long_one_short() {
        let (sender, sent) = mpsc::channel();
        let (ask, asked) = mpsc::channel();
        let player = Player::start(
            vec![frame(1, 50, 60_000)],
            move |u| sender.send(u.rgb).is_ok(),
            move || ask.send(()).unwrap(),
        );
        asked.recv_timeout(Duration::from_secs(1)).unwrap();
        player
            .send(Frames {
                list: vec![frame(2, 50, 60_000)],
                append: true,
            })
            .unwrap();
        thread::sleep(Duration::from_millis(300));
        assert_eq!(sent.try_iter().count(), 1);
        player.stop();
    }

    #[test]
    fn new_frames_replace_a_long_one_at_once() {
        let (sender, sent) = mpsc::channel();
        let player = Player::start(
            vec![frame(1, 50, 60_000)],
            move |u| sender.send(u.rgb).is_ok(),
            || {},
        );
        assert_eq!(sent.recv().unwrap(), Some([1, 0, 0]));
        player
            .send(Frames {
                list: vec![frame(9, 50, 60_000)],
                append: false,
            })
            .unwrap();
        assert_eq!(
            sent.recv_timeout(Duration::from_secs(1)).unwrap(),
            Some([9, 0, 0])
        );
        // Stopping does not wait for the minute to pass.
        let start = Instant::now();
        player.stop();
        assert!(start.elapsed() < Duration::from_secs(1));
    }

    #[test]
    fn keeps_an_even_pace() {
        let (sender, sent) = mpsc::channel();
        let start = Instant::now();
        let player = Player::start(
            vec![frame(1, 50, 33); 31],
            move |_| sender.send(start.elapsed()).is_ok(),
            || {},
        );
        let times: Vec<_> = sent.iter().take(31).collect();
        player.stop();
        assert!(
            (times[30].as_millis() as i64 - 990).abs() < 60,
            "{:?}",
            times[30]
        );
    }

    #[test]
    fn ends_when_the_light_stops_answering() {
        let player = Player::start(vec![frame(1, 50, 20)], |_| false, || {});
        while !player.thread.is_finished() {
            thread::yield_now();
        }
        assert!(player
            .send(Frames {
                list: vec![],
                append: false
            })
            .is_err());
    }
}
