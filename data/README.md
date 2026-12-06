# Where the numbers come from

The map has two views, and each one uses a different dataset:

| View    | Page                  | Dataset                                                               | Data years                | Map unit                                        |
| ------- | --------------------- | --------------------------------------------------------------------- | ------------------------- | ----------------------------------------------- |
| LAI     | `index.html`          | HUD/DOT Location Affordability Index v3                               | 2012–16 ACS, 2016 dollars | 2010 census tracts, or towns averaged from them |
| CNT H+T | `index.html?data=cnt` | CNT Housing + Transportation (H+T®) Affordability Index, 2025 release | 2022 ACS, 2022 dollars    | 2020 census tracts or census places             |

The LAI view's sources and model are documented step by step in [`methodology.html`](../methodology.html). This file covers the CNT data in detail and lists where every other file in this folder comes from.

## CNT H+T Index

**Source:** Center for Neighborhood Technology, [H+T Index data download](https://htaindex.cnt.org/download/data.php). Downloading requires a free registration and acceptance of CNT's license (see [License](#license) below). Massachusetts files were downloaded by hand:

| File                               | Geography          | Rows  | Key column                          |
| ---------------------------------- | ------------------ | ----- | ----------------------------------- |
| `htaindex2022_data_blkgrps_25.zip` | 2020 block groups  | 5,109 | `blkgrp`, 12-digit GEOID            |
| `htaindex2022_data_tracts_25.zip`  | 2020 census tracts | 1,613 | `tract`, 11-digit GEOID             |
| `htaindex2022_data_places_25.zip`  | Census places      | 248   | `place`, 7-digit GEOID, plus `name` |

Each zip holds a single CSV. All three CSVs have the same value columns. CNT wraps text cells in extra quotes (`"""250092103023"""`), so strip every `"` before using an ID.

The map uses the tract and place files (the Tracts / Places toggle); the block-group file is not mapped. `scripts/fetch_cnt.ts` joins each to its 2020 shapes from Census TIGERweb (places: incorporated places plus census-designated places) and writes `cnt_tracts.geojson` and `cnt_places.geojson`. Every CSV row gets a shape. Places leave gaps on the map wherever a town has no census place.

Census places are not Massachusetts towns. They cover cities and census-designated places (villages such as "Acushnet Center"), but not most of the state's 351 towns. Towns are county subdivisions, and CNT does not publish county subdivisions. For a place, `blkgrps` can be fractional because CNT apportions block groups that a place boundary splits.

### How CNT builds the numbers

From CNT's [About page](https://htaindex.cnt.org/about/) and [Methods document](https://htaindex.cnt.org/about/method-2022.pdf):

- **Inputs:** 2022 ACS 5-year estimates; 2021 LEHD (LODES) jobs; AllTransit™ transit service, built from 2024 schedules. The Methods document is dated November 2022 and still says "2019 ACS". The release notes on the About page give the current inputs.
- **H (housing)** is observed, not modeled. It is the median selected monthly owner cost for owners with a mortgage and the median gross rent, averaged and weighted by the block group's owner and renter shares. The result is `h_cost`, in $/month.
- **T (transportation)** is modeled. Three regressions estimate car ownership, car use (vehicle miles traveled) and transit use from 16 neighborhood and household variables, such as density, block size, job access and transit service. Each estimate is then priced:
  - **Car ownership:** costs from the Consumer Expenditure Survey.
  - **Driving:** a cost per mile.
  - **Transit:** agency fare revenue, allocated to block groups by their modeled transit commuters.

  `t_cost = auto_ownership_cost + vmt_cost + transit_cost` (checked: the parts sum to within $1, from rounding).

- **Standard households.** To isolate the effect of place, the model is run for fixed households, not the people who actually live there:

  | Suffix   | Household                                                                                    | Income (checked against the data)              |
  | -------- | -------------------------------------------------------------------------------------------- | ---------------------------------------------- |
  | `_ami`   | Regional typical: area median income, plus the region's average household size and commuters | e.g. Boston CBSA $107,100; Springfield $70,600 |
  | `_80ami` | Regional moderate: 80% of area median income                                                 | 0.8 × the AMI figure                           |
  | `_nmi`   | National typical: US median household income                                                 | $75,100 everywhere                             |

  "Region" is the block group's CBSA (`cbsa` column). The 11 block groups with no `cbsa` are on Nantucket, which is outside any CBSA; their income is about $136,000 (the county median).

- **Share of income:** `h_*` = `h_cost` × 12 ÷ income; `t_*` = `t_cost_*` ÷ income; `ht_*` is the sum. All three are rounded to whole percents. CNT's affordability benchmark is H+T ≤ 45% of income.
- **Scores:** `compact_ndx` (Compact Neighborhood Score) and `emp_ovrll_ndx` (Job Access Score) run 0–10. A score is the block group's percentile rank among all block groups nationally, divided by 10; it is not a direct measure.

### Columns

| Column                                                                               | Meaning                                                                                                                                                            | Unit         |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------ |
| `cbsa`                                                                               | Metro or micro area that sets the household incomes                                                                                                                | name         |
| `blkgrps`, `population`, `households`, `land_acres`                                  | Size of the area                                                                                                                                                   | count, acres |
| `ht_*`, `h_*`, `t_*`                                                                 | Housing + transportation, housing, transportation                                                                                                                  | % of income  |
| `h_cost`                                                                             | Tenure-weighted housing cost (see above)                                                                                                                           | $/month      |
| `median_smoc`                                                                        | Median selected monthly owner costs, owners with a mortgage (ACS)                                                                                                  | $/month      |
| `median_gross_rent`                                                                  | Median gross rent (ACS)                                                                                                                                            | $/month      |
| `pct_owner_occupied_hu`, `pct_renter_occupied_hu`                                    | Tenure split                                                                                                                                                       | %            |
| `t_cost_*`                                                                           | Modeled transportation cost                                                                                                                                        | $/year       |
| `auto_ownership_cost_*`, `vmt_cost_*`, `transit_cost_*`                              | Parts of `t_cost_*`                                                                                                                                                | $/year       |
| `autos_per_hh_*`                                                                     | Modeled cars per household                                                                                                                                         | cars         |
| `vmt_per_hh_*`                                                                       | Modeled vehicle miles traveled per household                                                                                                                       | miles/year   |
| `pct_transit_commuters_*`                                                            | Modeled share of commuters taking transit                                                                                                                          | %            |
| `transit_trips_*`                                                                    | Modeled transit trips per household                                                                                                                                | trips/year   |
| `co2_per_hh_local`, `co2_per_acre_local`                                             | CO₂ from household driving                                                                                                                                         | tonnes/year  |
| `compact_ndx`, `emp_ovrll_ndx`                                                       | Compact Neighborhood and Job Access scores                                                                                                                         | 0–10         |
| `gross_hh_density`, `hh_gravity`, `frac_sfd`, `emp_gravity`, `emp_ndx`, `block_size` | Model inputs: household density, household intensity, single-family-detached share, job intensity, job mix index, block size (definitions in the Methods document) | various      |

127 block groups have blank estimates. 54 of them have no households (water, parks); CNT does not say why the others are blank. ACS also suppresses medians for small samples, so `median_gross_rent` is blank for about a third of block groups.

### License

CNT's [Data License Agreement](https://htaindex.cnt.org/download/data.php) allows research, internal and personal non-commercial use. It bars redistributing the data "in whole or in part", except for limited portions in publications, which must cite CNT and include this legend:

> The Center for Neighborhood Technology bears no responsibility for the analyses or interpretations of the data presented here.

## Other files

| File                                       | Source                                                                                                                                                                                            | Written by                 |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| `lai_tracts.geojson`                       | [HUD/DOT LAI v3](https://www.hudexchange.info/programs/location-affordability-index/) ArcGIS layer; tract medians from the ACS 2012–16 summary file; towns from TIGERweb 2010 county subdivisions | `scripts/fetch_lai.ts`     |
| `study_area.geojson`                       | Outer edges of the LAI tracts, per LAI region and statewide                                                                                                                                       | `scripts/fetch_area.ts`    |
| `towns.geojson`, `gateway_cities.geojson`  | TIGERweb 2010 county subdivisions; Gateway Cities list from [MGL c.23A §3A](https://www.mass.gov/doc/gatewaycitiesdocx/download)                                                                  | `scripts/fetch_towns.ts`   |
| `mbta_lines.geojson`                       | MBTA rail lines from MassGIS                                                                                                                                                                      | `scripts/fetch_transit.ts` |
| `cnt_tracts.geojson`, `cnt_places.geojson` | CNT tract and place CSVs (above), with TIGERweb 2020 tract and place shapes                                                                                                                       | `scripts/fetch_cnt.ts`     |

`bun run data` regenerates every GeoJSON file, in dependency order. The CNT zips have to be downloaded by hand first.
