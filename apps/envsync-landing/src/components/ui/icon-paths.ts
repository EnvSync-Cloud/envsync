/** Shapes on a 24 px grid, drawn with a 2 px stroke. The names are what each one stands for. */
export const ICON_PATHS = {
  Secret:
    '<path d="M19.52 9.26A8 8 0 1 1 14.74 4.48"/><circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/>',
  Environment:
    '<path d="M15 4H8.5A4.5 4.5 0 0 0 4 8.5V15.5A4.5 4.5 0 0 0 8.5 20H15.5A4.5 4.5 0 0 0 20 15.5V9"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/>',
  Project:
    '<rect x="3.5" y="5" width="17" height="15" rx="4"/><path d="M3.5 9.5H20.5"/><circle cx="7" cy="7.25" r="1" fill="currentColor" stroke="none"/>',
  Sync: '<path d="M4.95 9.43A7.5 7.5 0 0 1 18.95 9.19"/><path d="M19.05 14.57A7.5 7.5 0 0 1 5.05 14.81"/><path d="M17.8 5.6L19 9.2L15.4 9.6"/><path d="M6.2 18.4L5 14.8L8.6 14.4"/>',
  Inject:
    '<path d="M20.08 9.61A7 7 0 1 1 15.89 5.42"/><path d="M2.5 12H10"/><path d="M7.5 9.5L10 12L7.5 14.5"/><circle cx="13.5" cy="12" r="1.7" fill="currentColor" stroke="none"/>',
  "Request access":
    '<path d="M18.05 10.43A7.5 7.5 0 1 1 13.57 5.95"/><path d="M21.5 2.5L15.5 8.5"/><path d="M15.5 4.3V8.5H19.7"/>',
  Approved: '<path d="M19.52 9.26A8 8 0 1 1 14.74 4.48"/><path d="M8.4 12.2L11 14.7L15.6 9.6"/>',
  Denied: '<circle cx="12" cy="12" r="8"/><path d="M8 16L16 8"/>',
  Policy:
    '<path d="M12 3L19 6V11.5C19 15.6 16.1 19.1 12 20.5C7.9 19.1 5 15.6 5 11.5V6Z"/><circle cx="12" cy="11.5" r="1.7" fill="currentColor" stroke="none"/>',
  Agent:
    '<rect x="4.5" y="7" width="15" height="13" rx="3.5"/><path d="M12 7V4"/><circle cx="12" cy="3.2" r="1.2" fill="currentColor" stroke="none"/><path d="M9 12.5V14M15 12.5V14"/>',
  "Human sponsor":
    '<circle cx="12" cy="8" r="3.4" fill="currentColor" stroke="none"/><path d="M5 20A7 7 0 0 1 19 20"/>',
  "Audit log":
    '<path d="M8 6H20M8 12H20M8 18H16"/><circle cx="4" cy="6" r="1.3" fill="currentColor" stroke="none"/><circle cx="4" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="4" cy="18" r="1.3" fill="currentColor" stroke="none"/>',
  Receipt:
    '<path d="M6 3.5H18V20.5L15.5 19L13.5 20.5L12 19.5L10.5 20.5L8.5 19L6 20.5Z"/><path d="M9.5 8H14.5M9.5 12H14.5"/>',
  Rollback:
    '<path d="M4.48 9.26A8 8 0 1 1 6.34 17.66"/><path d="M3.2 6.6L4.5 10.2L8 8.8"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/>',
  Drift: '<path d="M3 8H21M3 16H9C12 16 12 12 15 12H21"/>',
  "Time-boxed": '<path d="M19.52 10.26A8 8 0 1 1 14.74 5.48"/><path d="M12 9V13L14.5 14.5"/>',
  Device:
    '<rect x="6.5" y="2.5" width="11" height="19" rx="3"/><circle cx="12" cy="17.5" r="1.2" fill="currentColor" stroke="none"/>',
  "Self-host":
    '<rect x="3.5" y="3" width="17" height="7.5" rx="2.5"/><rect x="3.5" y="13.5" width="17" height="7.5" rx="2.5"/><circle cx="7.5" cy="6.75" r="1.1" fill="currentColor" stroke="none"/><circle cx="7.5" cy="17.25" r="1.1" fill="currentColor" stroke="none"/>',
  Cloud:
    '<path d="M7 18.5H17A4 4 0 0 0 17.6 10.6A6 6 0 0 0 6.2 9.4A4.6 4.6 0 0 0 7 18.5Z"/><circle cx="12" cy="14.2" r="1.3" fill="currentColor" stroke="none"/>',
  CLI: '<rect x="2.5" y="4" width="19" height="16" rx="4"/><path d="M7 9.5L10 12L7 14.5M12.5 15H17"/>',
  Search:
    '<path d="M16.61 8.28A6.5 6.5 0 1 1 12.72 4.39"/><path d="M15.5 15.5L20.5 20.5"/><circle cx="10.5" cy="10.5" r="1.4" fill="currentColor" stroke="none"/>',
  Settings:
    '<path d="M4 7H20M4 17H20"/><circle cx="9" cy="7" r="2.6" fill="var(--color-ground)"/><circle cx="15" cy="17" r="2.6" fill="var(--color-ground)"/>',
  Team: '<circle cx="9" cy="8.5" r="2.8" fill="currentColor" stroke="none"/><path d="M3.5 19A5.5 5.5 0 0 1 14.5 19"/><path d="M15.5 5.8A2.8 2.8 0 0 1 15.5 11.2M17 14.2A5.5 5.5 0 0 1 20.5 19"/>',
  Alert:
    '<path d="M6 16.5V11A6 6 0 0 1 18 11V16.5L19.5 18H4.5Z"/><path d="M10 21H14"/><circle cx="12" cy="11" r="1.4" fill="currentColor" stroke="none"/>',
  Copy: '<rect x="8.5" y="8.5" width="12" height="12" rx="3"/><path d="M15.5 5.5V5A1.5 1.5 0 0 0 14 3.5H5A1.5 1.5 0 0 0 3.5 5V14A1.5 1.5 0 0 0 5 15.5H5.5"/>',
  Integration:
    '<path d="M12.23 10.46A4.5 4.5 0 1 1 9.54 7.77"/><path d="M11.77 13.54A4.5 4.5 0 1 1 14.46 16.23"/>',
  "Rotate key":
    '<path d="M19.52 9.26A8 8 0 1 1 14.74 4.48"/><path d="M12.79 1.45L14.74 4.48L11.30 5.55"/><circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none"/>',
  Forward: '<path d="M17.08 11.11A7 7 0 1 1 12.89 6.92"/><path d="M15 3H21V9M21 3L14 10"/>',
  Plus: '<path d="M12 5V19M5 12H19"/>',
  Close: '<path d="M6 6L18 18M18 6L6 18"/>',
  Aside: '<path d="M6 12H18"/>',
  Check: '<path d="M5.5 12.5L10 17L18.5 7.5"/>',
  Pick: '<path d="M8 9.5L12 5.5L16 9.5M8 14.5L12 18.5L16 14.5"/>',
  Show: '<path d="M3 12C5.5 7.5 8.5 5.5 12 5.5S18.5 7.5 21 12C18.5 16.5 15.5 18.5 12 18.5S5.5 16.5 3 12Z"/><circle cx="12" cy="12" r="2.4" fill="currentColor" stroke="none"/>',
  Look: '<circle cx="12" cy="12" r="8"/><path d="M12 4A8 8 0 0 1 12 20Z" fill="currentColor" stroke="none"/>',
  Overview: '<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M4 10H20M11 10V20"/>',
} as const;

export type IconName = keyof typeof ICON_PATHS;
