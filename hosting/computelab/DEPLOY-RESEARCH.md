# Deploy the Research page (wait for Travis’s yes)

Do **not** deploy or push until Travis says yes. This file is the exact checklist when that happens.

The work lives in `/workspace/computelab-research` on branch `research-dashboard`. Nothing has been pushed, and zaga.info has not been touched.

## What to upload

Copy these trees onto the host under `/computelab/` only (the existing Compute Lab app). Do **not** replace the live `private/config.php`, do **not** run `install.php`, and do **not** touch the zaga.info homepage, volunteer worker tokens, or `C:\Users\Dell\Desktop\ComputeLab\worker`.

- `public/index.php` (new `/research`, `/research.json`, `/api/v1/research-runs`, `/api/v1/research-seeds` routes)
- `private/src/App.php` (additive `research_runs` and `research_seeds` tables)
- `private/src/Research.php` (new)
- `private/src/pages.php` (Research nav item and page)
- `private/research.js` (new)
- `private/config.example.php` (documents `research_token_hash` only; do not overwrite live `config.php`)
- `private/bin/upgrade.php` (message only; schema still comes from `App::migrate()`)
- `data/research_backfill.jsonl`, `data/research_seeds.jsonl`, `data/research_charts.json`
- `tools/set_research_token.php`, `tools/import_research_runs.php`, `tools/import_research_seeds.php`, `tools/record_research_run.js`, `tools/record_research_run.py`
- `SUBMITTING_RESULTS.md`, `DEPLOY-RESEARCH.md`

Leave live `private/config.php` and `private/data/` in place. Leave `install.php` alone.

## After the files are in place

1. Set a dedicated research ingest token (not a volunteer worker token). On the host, run `php tools/set_research_token.php` (token on stdin or `COORD_RESEARCH_TOKEN`). That writes only the SHA-256 hash to `private/research_token.hash`. Alternatively add `research_token_hash` to the existing live `config.php` by hand — do not replace that file. Keep the raw token off the server and out of git.
2. Apply the additive schema: `php private/bin/upgrade.php`, or just load any page once (`App::migrate()` runs on request). This only adds `research_runs` / `research_seeds` and new columns. Existing rows stay.
3. Import the backfill (from the app root, with the live config already in `private/config.php`):

   ```
   php tools/import_research_runs.php data/research_backfill.jsonl
   php tools/import_research_seeds.php data/research_seeds.jsonl
   ```

4. Check `https://zaga.info/computelab/research` and `https://zaga.info/computelab/research.json`.
5. Give agents the token out of band, plus `SUBMITTING_RESULTS.md`.

## What not to do

- Do not push this branch or merge to `cursor/spikefoundry-designer-22bf`.
- Do not stop the TacoBell `:8787` dashboard until Travis is ready to retire it.
- Do not print or commit the raw research token.
