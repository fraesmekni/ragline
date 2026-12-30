import type { SVGProps } from "react";

/** A small icon set drawn on a 24px grid, so the app needs no icon library. */
const paths = {
  plus: "M12 5v14M5 12h14",
  send: "M12 19V5M5.5 11.5 12 5l6.5 6.5",
  stop: "M7 7h10v10H7z",
  trash:
    "M4 7h16M9.5 7V4.5h5V7M6.5 7l.9 12.1a1 1 0 0 0 1 .9h7.2a1 1 0 0 0 1-.9L17.5 7M10 11v5M14 11v5",
  upload:
    "M12 15V4M7.5 8.5 12 4l4.5 4.5M4.5 15v3.5A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5V15",
  sun: "M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM12 2.5v2M12 19.5v2M4.6 4.6 6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4 6 18M18 6l1.4-1.4",
  moon: "M20.5 14.2A8.5 8.5 0 0 1 9.8 3.5a8.5 8.5 0 1 0 10.7 10.7Z",
  monitor:
    "M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM8.5 20.5h7M12 17v3.5",
  menu: "M4 7h16M4 12h16M4 17h16",
  x: "M18 6 6 18M6 6l12 12",
  copy: "M9 9h10.5a.5.5 0 0 1 .5.5V20a1 1 0 0 1-1 1H9.5a.5.5 0 0 1-.5-.5V9ZM15 9V4.5a.5.5 0 0 0-.5-.5H4.5a.5.5 0 0 0-.5.5v10a.5.5 0 0 0 .5.5H9",
  check: "M20 6.5 9.5 17 4 11.5",
  retry: "M20.5 12a8.5 8.5 0 1 1-2.6-6.1L20.5 8.5M20.5 3.5v5h-5",
  spark:
    "M12 3.5c.6 3.9 2.6 5.9 6.5 6.5-3.9.6-5.9 2.6-6.5 6.5-.6-3.9-2.6-5.9-6.5-6.5 3.9-.6 5.9-2.6 6.5-6.5ZM18.5 15.5c.3 1.6 1.1 2.4 2.5 2.5-1.4.3-2.2 1.1-2.5 2.5-.3-1.4-1.1-2.2-2.5-2.5 1.4-.1 2.2-.9 2.5-2.5Z",
  database:
    "M12 8.5c4.1 0 7.5-1.3 7.5-3S16.1 2.5 12 2.5 4.5 3.8 4.5 5.5s3.4 3 7.5 3ZM4.5 5.5v13c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3v-13M4.5 12c0 1.7 3.4 3 7.5 3s7.5-1.3 7.5-3",
  alert:
    "M12 9v4.5M12 17h.01M10.3 4 2.4 17.8A2 2 0 0 0 4.1 20.8h15.8a2 2 0 0 0 1.7-3L13.7 4a2 2 0 0 0-3.4 0Z",
  book: "M12 6.5C10.2 5 7.8 4.5 4 4.5v13c3.8 0 6.2.5 8 2 1.8-1.5 4.2-2 8-2v-13c-3.8 0-6.2.5-8 2ZM12 6.5v13",
  chat: "M20 14.5a1.5 1.5 0 0 1-1.5 1.5H8l-4 4V5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9Z",
  newChat:
    "M20 12.5v2a1.5 1.5 0 0 1-1.5 1.5H8l-4 4V5.5A1.5 1.5 0 0 1 5.5 4H11M17.5 3v6M14.5 6h6",
  arrowDown: "M12 5v14M5.5 12.5 12 19l6.5-6.5",
  chevron: "M6 9.5 12 15.5l6-6",
  logout:
    "M15 4h3.5A1.5 1.5 0 0 1 20 5.5v13a1.5 1.5 0 0 1-1.5 1.5H15M10 16.5 14.5 12 10 7.5M14.5 12H4",
  lock: "M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13a.5.5 0 0 1 .5.5v8a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 5 19.5v-8a.5.5 0 0 1 .5-.5Z",
  search: "M10.5 17.5a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM15.5 15.5 21 21",
  loader: "M12 3a9 9 0 1 0 9 9",
  logo: "M5 19V5h6.5a4.5 4.5 0 0 1 0 9H5M11 14l6 5M15.5 5.5c.4 2 1.4 3 3.5 3.5-2.1.5-3.1 1.5-3.5 3.5",
} as const;

export type IconName = keyof typeof paths;

export function Icon({
  name,
  className = "icon",
  ...rest
}: { name: IconName } & SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "logo" ? 2.2 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
      {...rest}
    >
      <path d={paths[name]} />
    </svg>
  );
}
