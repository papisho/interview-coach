# Premier League Predictor — verified knowledge

Sources: public repo `papisho/premier-league-predictor` and private repo `papisho/premier-league-predictor-models` (shallow clones, December 13, 2026). Numbers come from checked-in reports that the pipeline rewrites; they change as the season goes on. Every fact names its file. If a fact is not here, the coach must not invent it.

## One-line pitch

An end-to-end ML system that forecasts every Premier League match (win/draw/loss, correct score, double chance, over/under, both teams to score), retrains itself on a daily GitHub Actions pipeline, and publishes every prediction before kickoff to a frozen public log graded against bookmakers (`README.md`).

## Problem and user

- Goal: honest, well-calibrated match probabilities, measured against the strongest benchmark available, the betting market (`README.md` "Results").
- Users: visitors to a Streamlit site showing predictions, a matchweek strength strip, league news, track record and progress (`app/streamlit_app.py`, `README.md` "What this project demonstrates").
- Built on a $0 budget: free data sources, GitHub Actions, Streamlit Cloud (`README.md`).

## Architecture and data flow

- Python 3.12; pandas, NumPy, SciPy, scikit-learn, LightGBM, DuckDB, Matplotlib, Plotly, Streamlit, pytest, GitHub Actions (`README.md` tech stack, `.github/workflows/update.yml`).
- Package layout `src/plpred/`: `ingest/` (one module per source), `features/` (Elo, form, odds), `models/` (baselines, logistic, LightGBM, Dixon-Coles, draw experiments, ensemble), `evaluate/` (metrics, walk-forward backtest, markets backtest), `markets.py`, `pipeline.py`, `progress.py`, `gameweek.py`, `bets.py`, `teams.py`.
- Storage: DuckDB at `data/pl.duckdb` (`src/plpred/config.py`). Data from season 2000-01 (`FIRST_SEASON_START = 2000`). README roadmap: 26 seasons, 10,000+ matches.
- Data sources (`README.md`, `src/plpred/ingest/`): football-data.co.uk (results, stats, odds since 2000-01, current-season xG, fixtures); Fantasy Premier League API (fixture fallback, injuries/suspensions, snapshotted every run); xGTables/Understat CSVs (historical xG 2017–2025); football-data.org (backup, free token); ClubElo (optional cross-check); BBC Sport PL RSS for site headlines only.
- Team names: football-data.co.uk spellings are canonical; an alias table maps other sources onto them so joins don't silently drop matches (`src/plpred/teams.py`). Old CSVs are decoded as latin-1 (`ingest/football_data.py` line ~67).
- Daily pipeline (`pipeline.py` docstring "ingest → features → grade → retrain → gate → predict → publish"; `README.md` mermaid): fetch results/fixtures/odds/injuries → grade frozen predictions → if the open gameweek is fully finished and graded, retrain → promotion gate → predict remaining open-gameweek fixtures → publish log, reports, README tables.
- CI (`.github/workflows/update.yml`): cron daily 07:00 UTC; Sun/Mon 23:00 UTC to catch late kickoffs; monthly (1st, 05:00 UTC) full walk-forward backtest and refreshed ensemble weights; manual dispatch with `full_backtest` input. Runs `pytest -q` before updating. 30-minute timeout; `concurrency` group so runs don't overlap. Checks out the private model repo with a deploy key secret (`MODELS_DEPLOY_KEY`) and fails fast if it isn't set; pushes model changes to the private repo and predictions/reports to the public repo as `pl-predictor-bot`.
- Model store (private repo): `current.joblib` (live ensemble), `candidate.joblib`, `registry.json` (every training run with gate result), `ensemble_weights.json`, `ensemble_components.json` (`premier-league-predictor-models/README.md`).

## Key components

### Features (all leak-free: only matches finished before kickoff)
- Elo (`features/elo.py`, own implementation): K = 20, home advantage = 60 rating points, 20% regression to the league mean between seasons, base 1500; promoted teams start at the mean of the relegated teams' ratings (fallback 1400). FiveThirtyEight-style margin-of-victory multiplier `ln(|gd|+1) × 2.2 / (elo_gap×0.001 + 2.2)`, damped when favourites win big. Unplayed fixtures get current ratings and do not update them.
- Rolling form (`features/form.py`): 5- and 10-game windows over points, goals for/against, shots, shots on target, xG for/against, yellows, reds; venue-specific 5-game form; season points-per-game; rest days capped at 21. Every rolling value is `shift(1)` so it excludes the current match.
- Odds (`features/odds.py`): implied probabilities with the bookmaker margin removed by proportional normalisation `p_i = (1/o_i) / Σ(1/o_j)`. Production odds features: `book_p_h`, `book_p_d`, `book_p_a`, `book_p_over25` (`features/__init__.py`). Closing-line odds are stored for benchmarking only, never as a same-match input. Lagged open→close movement (`home_move_l5`, `away_move_l5`) is computed but excluded because walk-forward tests showed no RPS gain.
- Feature coverage gate (`features/__init__.py` `feature_columns`): a column is used only if ≥ 50% of training rows are non-null (`MIN_COVERAGE = 0.5`); xG columns also need ≥ 2,000 non-null values (`XG_MIN_COUNT`).

### Models
- Baselines (`models/baselines.py`): historical base rates; Elo-only multinomial logistic regression on Elo diff; bookmaker consensus (margin removed, Elo fallback when odds missing).
- Logistic regression (`models/classifier.py` `LogisticModel`): median imputation → StandardScaler → multinomial LogisticRegression with `C = 0.01` (strong L2), `max_iter = 2000`.
- LightGBM (`LGBMModel`): params tuned on 2016–18 walk-forward — learning_rate 0.01, num_leaves 4, min_child_samples 300, subsample 0.8, colsample_bytree 0.4, reg_lambda 20. Early stopping (100 rounds, up to 2,000 trees) on the last training season, then temperature scaling fitted on that season (bounded 0.5–3.0), then refit on all data with trees scaled by data size.
- Dixon-Coles (`models/dixon_coles.py`): home goals ~ Poisson(exp(home_adv + attack[home] + defence[away])), away ~ Poisson(exp(attack[away] + defence[home])), with a low-score correction ρ for 0-0, 1-0, 0-1, 1-1. Exponential time decay ξ = 0.0019/day (≈ one-year half-life), 3-year window, ridge penalty 2.0 toward a prior, promoted-team prior attack −0.25 / defence +0.25. Two-stage fit: weighted Poisson MLE with an analytic gradient (L-BFGS-B), then ρ by 1-D bounded search in [−0.2, 0.2]. Output: a full scoreline grid up to 10 goals each. Refit weekly in backtest.
- Draw experiments (`models/draw.py`): `hierarchical_draw` (predict P(draw) first, then split home/away) and `draw_recalibrated`; neither beat logistic (`reports/improvement_comparison.csv`: 0.19994 and 0.19980 vs logistic 0.19979).
- Ensemble (`models/ensemble.py`): weighted average; weights found by grid search over the simplex in 0.05 steps minimising RPS on out-of-sample backtest predictions; `select_components` picks up to 3 of the candidates. In backtest, weights for each test season come only from earlier seasons.
- Production weights (`premier-league-predictor-models/ensemble_weights.json`): logistic 0.85, LightGBM 0.0, Dixon-Coles 0.15. Per-season backtest weights (`reports/ensemble_weights_by_season.csv`): logistic 0.7–0.9, LightGBM 0–0.05, Dixon-Coles 0.1–0.25.

### Markets (`markets.py`)
- One grid for every market: the Dixon-Coles scoreline grid is rescaled so its home-win, draw and away-win regions equal the ensemble's probabilities (`align_grid`), then correct score, double chance, over/under 1.5/2.5/3.5, BTTS, clean sheets and expected goals are all read from it. Markets stay consistent with the headline pick (tested in `tests/test_models.py::test_markets_are_consistent_with_aligned_probabilities`).
- Bet labels (`bets.py`): Best (highest probability), Risk (next highest ≥ 0.5 from a different market family), Smart (1X2 outcome where model most exceeds bookmaker), Goals, BTTS.

### Evaluation (`evaluate/`)
- Metrics (`evaluate/metrics.py`): RPS (mean squared error of cumulative probabilities, divided by K−1; respects outcome order), log loss, Brier, accuracy, calibration table (10 bins, ≥10 per bin).
- Walk-forward backtest (`evaluate/backtest.py`): each test season is predicted by models trained only on earlier seasons (training from 2003; 2000–02 are Elo burn-in). Models with weekly refit (Dixon-Coles) are refit before every week of the test season.
- Backtest components start 2016; 2016–18 were used for tuning; headline numbers use only 2019+ (`pipeline.py` `BACKTEST_FROM = 2016`, `REPORT_FROM = 2019`).

### Promotion gate (`pipeline.py` `retrain`)
- Train a probe ensemble without the last 50 completed matches (`GATE_HOLDOUT = 50`), score it on those 50, and compare with the RPS the live model actually achieved on the same matches from the frozen log. Promote if candidate RPS ≤ live RPS + 0.005 (`GATE_TOLERANCE`). Needs ≥ 10 overlapping logged predictions; otherwise promote with a reason. Every run is written to `registry.json` with its reason.
- Registry (`premier-league-predictor-models/registry.json`): 2 runs, both promoted. Run 1 (2026-12-04, n_train 8,870): holdout RPS 0.21325, "no live model yet". Run 2 (2026-12-07, n_train 8,908): candidate 0.2197 vs live 0.2315 on 10 matches.
- "Plan C" (`docs/PROMOTION.md`, `pipeline.py` `train_candidate`/`promote_candidate`): train a candidate without replacing the live model until the weekend's locked predictions are graded; `candidate_meta.json` shows a candidate with `promoted: false`.
- Predictions: only the open gameweek is predicted; predictions for games that have kicked off are frozen; future gameweeks wait until the open week is graded (`predict_upcoming` docstring; tests in `tests/test_pipeline.py`).

## AI/ML specifics: metrics with exact numbers

Walk-forward backtest, 2,790 held-out matches, 2019-20 onward (`reports/backtest_summary.csv`, `README.md` table, updated 2026-12-13):

| Model | RPS | Log loss | Accuracy |
|---|---|---|---|
| Bookmaker consensus | 0.1985 | 0.970 | 54.2% |
| Ensemble | 0.1997 | 0.977 | 53.2% |
| Logistic regression | 0.1998 | 0.978 | 53.3% |
| LightGBM | 0.2012 | 0.983 | 53.2% |
| Dixon-Coles | 0.2030 | 0.984 | 53.0% |
| Elo only | 0.2049 | 0.991 | 52.6% |
| Base rates | 0.2340 | 1.073 | 43.4% |

- Gap to bookmakers: about 0.0012 RPS (0.19968 vs 0.19849).
- Per season (`reports/backtest_by_season.csv`): ensemble beat bookmakers in 2019-20 (0.19717 vs 0.19871), 2023-24 (0.18332 vs 0.18379) and very narrowly 2024-25 (0.19734 vs 0.19739); behind in 2020-21, 2021-22, 2022-23, 2025-26 and 2026-27 (partial, 130 matches).
- Without odds features: logistic 0.20309, LightGBM 0.20554 (`reports/improvement_comparison.csv`) — market odds are the single biggest feature gain.
- Closing line (`reports/closing_line_benchmark.csv`): opening odds RPS 0.19849, closing odds RPS 0.19718 on 2,790 matches.
- Milestones (`README.md`, `reports/milestones.csv`): v0 base rates 0.2340 → v1 Elo 0.2049 → v2 + rolling form 0.2031 → v3 + market odds 0.1998 → v4 Dixon-Coles standalone 0.2030 (unlocks scorelines) → v5 ensemble 0.1997.
- Secondary markets (`reports/markets_backtest.csv`, 2,790 matches): Over 2.5 Brier 0.2450 vs bookmaker 0.2411; Over 2.5 accuracy 57.6% vs 57.4%; BTTS Brier 0.2485 vs historical rate 0.2491; correct score hit rate 11.3% vs "always 1-1" 11.3%.
- Live record (`site/track_record.json`, `README.md`): 19 graded predictions, all before kickoff; model RPS 0.2046 vs bookmakers 0.2065; accuracy 36.8% for both.

## Design decisions and trade-offs

- Simple beat complex: on ~9,000 noisy matches L2-regularised logistic regression beat tuned LightGBM; the ensemble gives LightGBM ~0 weight instead of forcing it (`README.md` engineering notes; weights files).
- RPS as the main metric because outcomes are ordered (home, draw, away) — predicting a draw when the home side wins is less wrong than predicting an away win (`evaluate/metrics.py` docstring).
- Benchmark against the market, not just base rates; the bookmaker is the target to beat (`README.md`).
- Tune on 2016–18, report on 2019+ to keep test seasons untouched (`pipeline.py` constants).
- Ensemble weights fitted only on earlier seasons in backtest, to avoid leaking test data into weights (`ensemble.walk_forward`).
- One scoreline grid aligned to ensemble probabilities so all markets agree (`markets.py`).
- Elo computed in-house because ClubElo, Understat and FBref were unreachable during the build; optional sources degrade gracefully (`README.md` "Sources fail").
- Model weights live in a private repo reached by a deploy key; the public repo has code, reports and the log to verify results (`README.md`, workflow).
- Injury feature deferred: one FPL snapshot describes only the current squad, so training on it would leak the present into the past; collect 4–8 weeks of pre-match snapshots first (`docs/injury_feature_deferred.md`).
- Experiments kept only if walk-forward RPS improved: historical xG, draw models and odds movement were all tried and left out of production (`README.md` roadmap; `features/__init__.py` comments).

## Bugs and lessons learned

- Feature-sparsity bug caught in production: xG existed only for the current season, so it was imputed for 98% of training rows; the few real values looked like 10–24 sigma outliers and the first live predictions made Tottenham favourites against Arsenal. Fix: the ≥ 50% coverage gate plus a regression test (`README.md` engineering notes; `tests/test_features.py::test_sparse_columns_are_excluded`).
- Leakage tests: altering a result must not change earlier features (`tests/test_features.py::test_elo_is_leak_free`, `test_form_uses_only_previous_games`).
- Duplicate team naming in the log (e.g. "AFC" variants) handled by `canonicalize_prediction_log` (`tests/test_pipeline.py::test_canonicalize_prediction_log_drops_afc_duplicates`).
- Rescheduled games: a prediction is still graded if the match moved date (`pipeline.py` `grade` docstring).

## Security and safety

- No user data. Secrets only in GitHub Actions secrets (`MODELS_DEPLOY_KEY`, `FOOTBALL_DATA_ORG_TOKEN`); the workflow refuses to run without the deploy key (`.github/workflows/update.yml`).
- HTTP requests send a descriptive User-Agent (`config.py`).
- Site shows headlines only (title, summary, link, image); full articles stay on source sites (`README.md` data sources).
- "All rights reserved"; source published for review, no reuse license (`README.md`).

## Limitations

- Still ~0.001 RPS behind the market overall; behind it in most seasons.
- Live record is only 19 matches — far too small to claim beating the market live.
- Production features rely heavily on bookmaker odds; without odds, logistic RPS is 0.2031.
- Correct-score hit rate equals the naive "always 1-1" baseline (11.3%).
- No injury/lineup information in the model yet; xG not in production.

## Claims to verify before using in an interview

1. README badge says "tests 15 passing", but the repo has 12 test files with 54 `def test_` functions. Re-run `pytest` and quote the real number (or fix the badge).
2. README roadmap leaves "Public deployment (Streamlit Cloud)" unchecked while also linking a live demo at premier-league-predict.streamlit.app. Check the demo is up before saying it's deployed.
3. "Ahead of the market in 2019-20 and 2023-24": true in `reports/backtest_by_season.csv`; 2024-25 is also marginally ahead (0.19734 vs 0.19739) — effectively a tie.
4. Live "0.0019 ahead of the market" is on 19 matches; say "too early to tell" rather than claiming an edge.
5. README says LightGBM has "almost no ensemble weight"; the current production weight is exactly 0.0.
6. All reported numbers are regenerated by the pipeline; re-check README tables on the day of the interview.
