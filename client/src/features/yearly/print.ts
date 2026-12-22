export const printStyles = `
/* Mounted as a print-only stylesheet while the yearly tool is open. */
@page { size: A4 portrait; margin: 14mm 15mm; }

body > :not(#root),
#root > :not(.app-shell),
.app-shell > :not(.sky-main),
.sky-main > :not(.yearly-report),
.yearly-report .yearly-screen {
  display: none !important;
}

html, body, #root, .app-shell, .app-shell .sky-main, .yearly-report,
.yearly-content, .yearly-groups, .yearly-report [data-slot="card"] {
  display: block !important;
  width: auto !important;
  min-height: 0 !important;
  height: auto !important;
  margin: 0 !important;
  padding: 0 !important;
  overflow: visible !important;
  background: white !important;
  color-scheme: light;
  scrollbar-gutter: auto;
}

.yearly-report, .yearly-report * {
  animation: none !important;
  transition: none !important;
  transform: none !important;
  box-shadow: none !important;
  color: #18181b !important;
  overflow-wrap: anywhere;
  font-family: "PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Source Han Sans SC", "WenQuanYi Zen Hei", sans-serif;
}

.yearly-report [data-slot="card"] {
  border: none;
  border-radius: 0;
  margin-bottom: 3.5mm !important;
}

.yearly-report h2 {
  font-size: 13pt;
  line-height: 1.3;
  break-after: avoid;
  page-break-after: avoid;
}

.yearly-summary, .yearly-empty, .yearly-report tr, .yearly-report p {
  break-inside: avoid;
  page-break-inside: avoid;
}

.yearly-summary > div {
  padding-bottom: 2mm;
  border-bottom: 1.5pt solid;
  margin-bottom: 3mm;
}

.yearly-summary h2 { font-size: 18pt; }
.yearly-summary dl { grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 5mm; }
.yearly-summary dl > div { grid-column: auto; }
.yearly-summary dt, .yearly-summary dd, .yearly-report p { font-size: 9pt; line-height: 1.4; }
.yearly-summary dt + dd { font-size: 14pt; }

.yearly-report .yearly-plot {
  display: block;
  margin-bottom: 2mm;
  font-size: 9pt;
  break-inside: avoid;
  page-break-inside: avoid;
}

.yearly-trend > div, .yearly-report thead {
  break-after: avoid;
  page-break-after: avoid;
}

.yearly-trend > div, .yearly-report .yearly-plot figcaption { margin-bottom: 1mm; }
.yearly-categories table { margin-top: 1mm; }
.yearly-report table { font-size: 10pt; line-height: 1.35; border-collapse: collapse; }
.yearly-report thead { display: table-header-group; font-size: 9pt; }
.yearly-report th, .yearly-report td { padding: 0.5mm 0; border-bottom: 0.5pt solid #d4d4d4; }
.yearly-report thead th { border-bottom-color: #71717a; }

/* Chromium can ignore break-before outside an already split table. Keep the
   note in its last row so it prints once, together with the final amounts. */
.yearly-report p.yearly-note { display: block; margin-top: 3.5mm; }
.yearly-report tr.yearly-note { display: table-row; }
.yearly-report .yearly-note td { padding: 3.5mm 0 0; border: 0; }
.yearly-report tbody tr:first-child, .yearly-categories:last-child tbody tr:nth-last-child(-n+2) {
  break-before: avoid;
  page-break-before: avoid;
}
`
