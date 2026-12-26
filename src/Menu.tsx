import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";

export type MenuItem = { label: string; icon: ReactNode; danger?: boolean; disabled?: boolean; run: () => void };
type Open = { x: number; y: number; title: string; items: MenuItem[] };

let show: (menu: Open) => void = () => {};

/** For `onContextMenu`. The menu key and Shift+F10 come here too, with the focused element's place. */
export const menuOf = (title: string, items: () => (MenuItem | false)[]) => (event: MouseEvent) => {
  event.preventDefault();
  show({ x: event.clientX, y: event.clientY, title, items: items().filter((item) => item !== false) });
};

/** Text fields keep the menu of Windows, for cut and paste. */
export const blockMenus = () =>
  addEventListener("contextmenu", (event) => {
    if (!(event.target as Element).closest?.("textarea, input:not([type=range], [type=checkbox])")) event.preventDefault();
  });

/** Draws the menu that `menuOf` opens. */
export function MenuHost() {
  const [menu, setMenu] = useState<Open>();
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    show = setMenu;
    return () => void (show = () => {});
  }, []);

  useLayoutEffect(() => {
    if (!menu) return;
    const before = document.activeElement as HTMLElement | null;
    const element = list.current!;
    const { offsetWidth, offsetHeight } = element;
    // Opens to the other side where it would leave the window.
    element.style.left = `${Math.max(6, menu.x + offsetWidth > innerWidth - 6 ? menu.x - offsetWidth : menu.x)}px`;
    element.style.top = `${Math.max(6, Math.min(menu.y, innerHeight - offsetHeight - 6))}px`;
    element.focus();
    const close = () => setMenu(undefined);
    const outside = (event: Event) => !element.contains(event.target as Node) && close();
    addEventListener("pointerdown", outside, true);
    addEventListener("wheel", outside, true);
    addEventListener("blur", close);
    addEventListener("resize", close);
    return () => {
      removeEventListener("pointerdown", outside, true);
      removeEventListener("wheel", outside, true);
      removeEventListener("blur", close);
      removeEventListener("resize", close);
      if (element.contains(document.activeElement) || document.activeElement === document.body) before?.focus();
    };
  }, [menu]);

  if (!menu) return null;
  const onKeyDown = (event: React.KeyboardEvent) => {
    const buttons = [...list.current!.querySelectorAll("button:enabled")] as HTMLElement[];
    const now = buttons.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: now + 1, ArrowUp: now < 0 ? -1 : now - 1, Home: 0, End: -1 }[event.key];
    if (next !== undefined) buttons.at(next % buttons.length)?.focus();
    else if (event.key === "Escape" || event.key === "Tab") setMenu(undefined);
    else return;
    event.preventDefault();
    event.stopPropagation();
  };
  return (
    <div ref={list} role="menu" tabIndex={-1} aria-label={menu.title} className="menu" onKeyDown={onKeyDown}>
      {menu.items.map(({ label, icon, danger, disabled, run }) => (
        <button
          key={label}
          type="button"
          role="menuitem"
          tabIndex={-1}
          disabled={disabled}
          data-danger={danger}
          onClick={() => {
            setMenu(undefined);
            run();
          }}
        >
          {icon}
          {label}
        </button>
      ))}
    </div>
  );
}
