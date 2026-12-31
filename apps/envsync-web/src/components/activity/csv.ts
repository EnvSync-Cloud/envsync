/** A cell that starts like a formula would run in a spreadsheet, so it gets a quote in front. */
const cell = (text: string) => `"${(/^[=+\-@\t\r]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;

/** The mark at the start tells Excel that it is UTF-8. */
export const toCsv = (head: string[], rows: string[][]) =>
  `\uFEFF${[head.join(","), ...rows.map((row) => row.map(cell).join(","))].join("\r\n")}`;
