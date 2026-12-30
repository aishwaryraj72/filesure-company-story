# FileSure — Company Intelligence

A static, source-first company filings explorer built with HTML5, CSS3, vanilla JavaScript and Chart.js. It is designed for GitHub Pages and performs analysis entirely in the browser.

**Live Website:** https://aishwaryraj72.github.io/filesure-company-story/

**GitHub Repository:** https://github.com/aishwaryraj72/filesure-company-story

## Project folder structure

Keep the following structure together in one project folder. `index.html`, `styles.css`, `app.js`, `data-engine.js` and `filings.json` must sit at the project root (the same folder). The test file stays in the `tests` subfolder.

```text
filesure-builder/
├── index.html
├── styles.css
├── app.js
├── data-engine.js
├── filings.json
├── README.md
├── ai-chats/
│   ├── chatgpt-conversation.md
│   └── filesure-chatgpt-history.pdf
└── tests/
    └── data-engine.test.js
```

The stylesheet link in `index.html` is `styles.css`, and the default dataset is fetched from `./filings.json`. Do not move either file into a nested folder unless you also update the corresponding reference in `index.html` or `app.js`.

## Run locally

Open a terminal with the current working directory set to the project folder (the folder containing `index.html` and `filings.json`) and run:

```bash
python -m http.server 8000
```

Open http://localhost:8000. Browsers block the default `fetch()` from `file://` pages, so use the local server.

## Deploy to GitHub Pages

1. Create a GitHub repository and upload the contents of the project folder to the repository root.
2. Confirm `index.html`, `styles.css`, `app.js`, `data-engine.js` and `filings.json` are visible at the repository root.
3. Open **Settings → Pages**.
4. Select **Deploy from a branch**, choose `main` and `/ (root)`, then Save.
5. Open the published Pages URL after deployment completes.

No build step, backend, API key or database is required. Chart.js is loaded from jsDelivr; the application itself runs client-side.

## Load another dataset

Use **Upload filings** and select a JSON file with this structure:

```json
{
  "company": "Example Private Limited",
  "filings": [
    {"id":"F001","form":"Accounts","filed":"2024-10-30","financial_year":"2023-24","unit":"lakhs","revenue":125.5,"profit":12.4}
  ]
}
```

The source dataset is included as `filings.json` at the project root. Uploading another file replaces the in-memory view only; it does not overwrite the original file on disk or send data to a server.

## Data handling rules

- Original filing objects are never mutated. Derived fields are added to separate analysis objects.
- Supported units: rupees (×1), lakhs (×100,000), crores (×10,000,000).
- Dates in `YYYY-MM-DD` and `DD/MM/YYYY` formats are parsed for comparison; original date strings remain in source records.
- Exact duplicate records are detected by filing ID and equivalent record content after date normalization. Every row remains visible in the filing register; a repeated copy is labelled as a duplicate.
- Reused filing IDs with differing content are flagged for manual review.
- A unique, valid account filing explicitly marked as revised is preferred over earlier versions. If multiple valid revised filings exist, or multiple valid unmarked filings compete, the engine selects none and reports a conflict.
- A chartable account requires a valid financial year, parseable filing date, supported unit and finite revenue and profit values. Invalid records remain visible in filing history but are not silently used for financial selection.
- The financial chart and table include every financial year between the earliest and latest account year. Missing years are shown as unavailable; chart data uses `null` and `spanGaps: false`, so lines do not bridge the gap.
- Revenue movements above +100% or below −50% are review signals only and are evaluated only between consecutive financial years. They are not automatically corrected or excluded.
- Missing/unknown units are not converted and are excluded from financial selection.
- Exported analysis JSON contains the original dataset plus a separate `_filesure_analysis` section, including missing-year and selection-status information.

## Validation

Run the pure data-engine tests from the project root with:

```bash
node tests/data-engine.test.js
```

The automated test suite checks source-record retention, INR normalization, duplicate handling, revised filing selection, missing-year gaps, anomaly checks and other data-validation rules.

## AI development record

AI assistance was used during project development.

- **Original ChatGPT conversation:** https://chatgpt.com/share/6b34c578-3a28-83ec-b32c-b9f4105411f7
- **Conversation files:** Available in the `ai-chats/` folder.

## Dataset disclosure

The company and all figures in the supplied dataset are fictional and created for this assignment. They do not represent a real company or actual MCA records.

## Limitations

This is a browser-based analytical aid, not an audit, legal opinion, MCA verification service or proof of authenticity. It does not fetch external company records. Threshold-based alerts are heuristic and should be reviewed by a qualified professional.