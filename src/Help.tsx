import { AudioLines, Bluetooth, CalendarClock, CodeXml, Cpu, Hand, Rainbow, Share2, SlidersHorizontal, Sparkles, X, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { MOTIONS } from "./engine.ts";
import { REFERENCE } from "./reference.ts";

const TOPICS: { id: string; icon: LucideIcon; title: string; body: ReactNode }[] = [
  {
    id: "connection",
    icon: Bluetooth,
    title: "Connecting",
    body: (
      <dl>
        <dt>Connecting</dt>
        <dd>Glowdesk is reaching the light for the first time since it started.</dd>
        <dt>Retrying</dt>
        <dd>The light did not answer. Glowdesk tries again every 5 seconds until it does, and Try now skips the wait. After the computer wakes up, a Hue bulb can take about 20 seconds.</dd>
        <dt>Needs pairing</dt>
        <dd>The bulb answered but refused this computer. Only then do you have to pair it again.</dd>
        <dt>Checking how smooth it is</dt>
        <dd>The first time a light is on, Glowdesk measures how fast it takes changes and whether it fades by itself. A bulb dims for a second. The result is saved, and custom effects are timed to it.</dd>
      </dl>
    ),
  },
  {
    id: "effects",
    icon: Sparkles,
    title: "Effects and Custom",
    body: (
      <>
        <p>Effects are built into the light and keep running without Glowdesk. Custom effects are sent by Glowdesk moment by moment. They play with the window closed to the tray and stop when you quit.</p>
        <p>The Speed slider at 50% plays an effect at the times it was made with. The ends are 4 times slower and 4 times faster. Brightness sets the brightest point.</p>
        <p>Brightness never flashes more than 3 times a second, whatever the settings.</p>
      </>
    ),
  },
  {
    id: "follow",
    icon: AudioLines,
    title: "Music and Screen",
    body: (
      <>
        <p>In the Music tab, a light follows what this computer plays. In the Screen tab, it takes on the colors of a game or a film. Every light has its own settings, so one can follow the bass while another one shows the left edge of the screen.</p>
        <p>Turn up Smooth for calmer changes. Lights with single LEDs spread the sound or the picture along them. If it runs the wrong way, use Start from the other end.</p>
        <p>Nothing is recorded, saved or sent. Some streaming services block the picture, and their films show up black.</p>
        <p>Both use a little of the computer's power, and stop when you pick another color, scene or effect.</p>
      </>
    ),
  },
  {
    id: "automations",
    icon: CalendarClock,
    title: "Automations",
    body: (
      <>
        <p>Under Settings, Automations, Glowdesk can change the lights at a time, when you lock or unlock the computer, or when a program opens or closes. Start from a ready one and change it.</p>
        <p>Over 30 minutes makes the change slow, like a sunrise. If you change the brightness yourself meanwhile, Glowdesk leaves that light alone.</p>
        <p>They run while Glowdesk is open, also next to the clock. If the computer slept through a time by more than 5 minutes, that one is skipped.</p>
      </>
    ),
  },
  {
    id: "leds",
    icon: Rainbow,
    title: "Different colors along a strip",
    body: (
      <>
        <p>A strip only shows several colors at once in its built-in modes. From an app it takes one color at a time for the whole strip.</p>
        <p>To make your own moving effect, choose Sequence in the editor. It plays the strip's modes one after another, each for as long and as fast as you like. Mix from colors fills it for you: pick a movement and some of the 7 colors the strip has.</p>
      </>
    ),
  },
  {
    id: "computer",
    icon: Cpu,
    title: "Lights in the computer",
    body: (
      <>
        <p>Glowdesk lists what it finds under This computer. Gigabyte and ASUS motherboards, SteelSeries gear and many devices with Windows Dynamic Lighting show effects along their single LEDs or zones.</p>
        <p>For MSI and ASRock motherboards, memory and graphics cards, start the free program OpenRGB and turn on its SDK server. Then click the search button next to This computer.</p>
        <p>The Custom tab lists the effects made for single LEDs first, under Rainbows and Several colors at once. In your own effects, Offset between lights spreads the colors along the LEDs, and in code each LED group has its own i.</p>
        <p>Close the maker's lighting program, such as RGB Fusion, or both will change the lights at once.</p>
      </>
    ),
  },
  {
    id: "claps",
    icon: Hand,
    title: "Claps and the clock icon",
    body: (
      <>
        <p>Under Settings, Claps, pick a ready set or choose an action and a light for one to four claps. Glowdesk waits a moment after each clap in case another one follows. Pause between claps sets how long. If the bar does not move when you clap, choose another microphone.</p>
        <p>Right-click the icon next to the clock for a small menu with your lights and scenes. A left click opens the window.</p>
      </>
    ),
  },
  {
    id: "visual",
    icon: SlidersHorizontal,
    title: "Visual editor",
    body: (
      <>
        <p>The bar shows your colors in order. Click one to change it. Time is how long it takes to reach the next color, and Hold keeps it still for part of that.</p>
        <p>Movement adds changes on top of the colors. You can switch on as many as you like:</p>
        <dl>
          {Object.entries(MOTIONS).map(([key, { label, help }]) => (
            <div key={key}>
              <dt>{label}</dt>
              <dd>{help}</dd>
            </div>
          ))}
        </dl>
        <p>Under Playback, Soften averages everything over a short time. Offset between lights matters when several lights play the effect: at 50%, two lights are half a round apart.</p>
      </>
    ),
  },
  {
    id: "code",
    icon: CodeXml,
    title: "Code",
    body: (
      <>
        <p>Each line gives a name a value, and later lines can use it. Glowdesk works out the lines for every moment. Text after # is a note.</p>
        <pre>{"# A slow blue breath\nx = wave(6)\nhue = 200 + 30 * x\nbright = 20 + 70 * x"}</pre>
        <p>You can use + - * / % ^, comparisons such as t &gt; 5, and a choice: t % 10 &lt; 5 ? 200 : 300. Code can only calculate colors, so effects from other people are safe to try.</p>
        {REFERENCE.map(({ title, entries }) => (
          <section key={title}>
            <h4>{title}</h4>
            <dl className="reference">
              {entries.map(([example, meaning]) => (
                <div key={example}>
                  <dt>
                    <code>{example}</code>
                  </dt>
                  <dd>{meaning}</dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </>
    ),
  },
  {
    id: "share",
    icon: Share2,
    title: "Sharing",
    body: <p>Right-click an effect and choose Copy a link to share. The link holds the whole effect. Whoever opens it can add the effect to Glowdesk with one click, or paste the link with Paste an effect in the Custom tab.</p>,
  },
];

export default function Help({ topic, onClose }: { topic?: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const show = (id: string) => dialog.current!.querySelector(`#help-${id}`)!.scrollIntoView({ block: "start" });
  useEffect(() => {
    dialog.current!.showModal();
    if (topic) show(topic);
  }, []);
  return (
    <dialog ref={dialog} aria-labelledby="help-title" className="sheet manual" onClose={onClose}>
      <header className="editor-row">
        <h2 id="help-title" className="title flex-1">
          Help
        </h2>
        <button type="button" aria-label="Close help" title="Close" onClick={() => dialog.current!.close()} className="icon-button">
          <X />
        </button>
      </header>
      <div className="manual-body">
        <nav aria-label="Help topics">
          {TOPICS.map(({ id, icon: Icon, title }) => (
            <button key={id} type="button" onClick={() => show(id)}>
              <Icon aria-hidden="true" />
              {title}
            </button>
          ))}
        </nav>
        <div className="manual-text" tabIndex={0}>
          {TOPICS.map(({ id, icon: Icon, title, body }) => (
            <section key={id} id={`help-${id}`}>
              <h3>
                <Icon aria-hidden="true" />
                {title}
              </h3>
              {body}
            </section>
          ))}
        </div>
      </div>
    </dialog>
  );
}
