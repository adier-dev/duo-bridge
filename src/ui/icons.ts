const icons: Record<string, string> = {
  chats:
    '<path d="M21 12a9 9 0 0 1-9 9 9.5 9.5 0 0 1-4-.9L3 21l1.4-4.4A9 9 0 1 1 21 12Z"/><path d="M8 10h8m-8 4h5"/>',
  folder:
    '<path d="M3 6a2 2 0 0 1 2-2h5l2 3h7a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M3 10h18"/>',
  book: '<path d="M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Zm0 0v14"/>',
  inbox: '<path d="m3 12 3-8h12l3 8v7a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z"/><path d="M3 12h5l2 3h4l2-3h5"/>',
  task: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M8 8h8m-8 4h3m-3 4h2m3-1 2 2 3-4"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.8"/><path d="m16 16 5 5"/>',
  send: '<path d="M3 10 21 3l-7 18-3-8-8-3Zm8 3L21 3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  arrow: '<path d="M5 12h14m-6-6 6 6-6 6"/>',
  back: '<path d="M19 12H5m6-6-6 6 6 6"/>',
  up: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  out: '<path d="M14 4h6v6m0-6L10 14m0-10H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
  refresh: '<path d="M20 5v5h-5M4 19v-5h5m10-5a8 8 0 0 0-14-2m0 8a8 8 0 0 0 14 2"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 1 1 5 2.2c-1 .8-2 1-2 2.8m0 3h.01"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6m0 3.8h.01"/>',
  close: '<path d="M6 6l12 12M6 18 18 6"/>',
  check: '<path d="m5 12 4 4 10-10"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 5V4a1 1 0 0 0-1-1H5a2 2 0 0 0-2 2v10a1 1 0 0 0 1 1h1"/>',
  bookmark: '<path d="M6 5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v16l-6-5-6 5Z"/>',
  pin: '<path d="m15 3 6 6-3 1-5 5-1 5-8-8 5-1 5-5 1-3ZM8 16l-5 5"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  file: '<path d="M6 3h8l5 5v13H5V4a1 1 0 0 1 1-1Zm8 0v6h5M9 13h6m-6 4h4"/>',
  code: '<path d="m8 6-6 6 6 6m8-12 6 6-6 6M14 3l-4 18"/>',
  star: '<path d="M12 2c1.4 6.9 3.1 8.6 10 10-6.9 1.4-8.6 3.1-10 10C10.6 15.1 8.9 13.4 2 12 8.9 10.6 10.6 8.9 12 2Z"/>',
  face: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 1 1 16 0"/>',
  stop: '<rect x="5" y="5" width="14" height="14" rx="2"/>',
  archive: '<rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v12h14V8m-9 4h4"/>',
  layers: '<path d="m2 8 10-5 10 5-10 5L2 8Zm0 5 10 5 10-5M2 17l10 5 10-5"/>',
  bolt: '<path d="m13 2-9 12h7l-1 8 10-13h-8l1-7Z"/>',
  filter:
    '<path d="M3 6h5m4 0h9M3 18h10m4 0h4M3 12h1m4 0h13"/><circle cx="10" cy="6" r="2"/><circle cx="6" cy="12" r="2"/><circle cx="15" cy="18" r="2"/>',
  right: '<path d="m9 5 7 7-7 7"/>',
  shield: '<path d="M12 2 4 5v6c0 5 4 9 8 11 4-2 8-6 8-11V5l-8-3Z"/><path d="m8.5 12 2.5 2.5 5-5"/>',
  link: '<path d="m10 8 3-3a4.3 4.3 0 1 1 6 6l-3 3m-2 2-3 3a4.3 4.3 0 0 1-6-6l3-3m0 7 8-10"/>',
  edit: '<path d="M15 5l4 4M4 20l5-1L21 7l-4-4L5 15l-1 5Z"/>',
  share: '<path d="M3 9h17l-5-5m6 11H4l5 5"/>',
};
export const icon = (name: string, size = 16) =>
  '<svg aria-hidden="true" width="' +
  size +
  '" height="' +
  size +
  '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">' +
  (icons[name] || '') +
  '</svg>';
