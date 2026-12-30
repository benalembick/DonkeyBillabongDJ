# LUX discovery pack: LUX-00 and LUX-01

Date: 2026-12-30. Status: **stopped at checkpoint LUX-C0.** No application code was changed.

| Document | Content |
|---|---|
| [LUX-00 Repository Baseline](LUX-00_REPOSITORY_BASELINE.md) | Git state, outstanding work, build and test procedure, baseline results |
| [LUX-01 Functional Discovery](LUX-01_FUNCTIONAL_DISCOVERY.md) | Summary of findings (start here) |
| [Traceability matrix](LUX_TRACEABILITY.csv) | 157 rows, all required fields |
| [Acceptance register](LUX_ACCEPTANCE_REGISTER.csv) | One test per A/B requirement, programme tests, hardware list. All "Not tested" |
| [Mockup assessment](LUX_MOCKUP_ASSESSMENT.md) | All ten mockups, panel by panel |
| [Integration map](LUX_INTEGRATION_MAP.md) | VDJ sync, Performance Keys, Unified Show Control, decks, others |
| [Architecture and state ownership](LUX_ARCHITECTURE_STATE.md) | Services, layers, UI reuse, layout |
| [Performance baseline](LUX_PERFORMANCE_BASELINE.md) | What was measured, what was not, proposed thresholds |
| [Safety and output](LUX_SAFETY_OUTPUT.md) | Output path, gates, concerns |
| [Data compatibility](LUX_DATA_COMPATIBILITY.md) | Persisted formats, migration and rollback |
| [Implementation plan](LUX_IMPLEMENTATION_PLAN.md) | Sequence, complexity, navigation mapping |
| [Decisions and questions](LUX_DECISIONS.md) | What needs your approval |
| [mockups/](mockups) | The ten supplied mockups, copied for reference (about 9 MB, excluded from installers) |

## Evidence limits

- Findings come from reading source, running the automated tests and building the renderer. The running
  application was **not** driven, so no control is marked "verified".
- No hardware was used. Nothing was armed.
- Line-level reading covered the Lighting shell in full; other panels were inventoried from their JSX controls
  plus targeted reading of the services behind them.
