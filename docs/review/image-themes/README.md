# Review: seasonal and themed image styles

**CONFIRMED — draft review at 10/12 live acceptance cases.** The project owner
authorized publishing the feature branch for team review with cases **04 and 05
still Chưa đạt**. This is not full image-quality acceptance or approval to merge.

The two JPEGs here are the specifically requested output-only evidence from
previous authorized FLUX runs. They contain no application UI, account details,
local job/image IDs, signed delivery URLs, EXIF, IPTC or XMP metadata. They are
review evidence, not style-picker previews or production user records. Other QA
outputs, raw reports, logs, database exports and environment files remain local.
No additional FLUX call was made to prepare this review.

## Ca 04 — Mùa xuân — Chưa đạt

Original prompt:

> Ông già Noel cưỡi trên lưng một con tuần lộc có gạc phân nhánh, bay giữa trời cùng đàn tuần lộc. Ông thả các hộp quà xuống thung lũng hoa xuân bên dưới. Góc nhìn rộng.

- Model: FLUX.1 Schnell; aspect ratio: `auto` / Ảnh gốc; new conversation,
  no attachment or inherited reference image; translation revision `visual-terms-v9`.
- Expected: Santa and antlered reindeer flying; visible gifts falling below them
  without suspension strings.
- Observed: Santa/reindeer are airborne and gifts are below, but several gift
  boxes remain visibly connected to the reindeer by strings. **Chưa đạt**.
- The submitted scene retains `riding on the back of one reindeer with branching
  antlers`, `flying in the open sky together with a herd of reindeer`, `he is
  dropping gift boxes downward` and `wide view`. It does not separately state
  “already released from his hands” or “free fall without strings”. The spring
  direction does not ask for strings. No claim is made that the preset caused
  the defect or that term protection guarantees the model's physical rendering.

![Ca 04: gifts still attached by strings](case-04.jpeg)

## Ca 05 — Tết Việt Nam — Chưa đạt

Original prompt:

> Góc rộng của một ngôi nhà nhỏ bên lối đi. Thấy toàn bộ ngôi nhà và lối đi. Một chậu mai vàng cạnh cửa, sân vắng người.

- Model: FLUX.1 Schnell; aspect ratio: `auto` / Ảnh gốc; new conversation,
  no attachment or inherited reference image; translation revision `visual-terms-v9`.
- Expected: the entire main house and footpath visible, yellow apricot blossoms
  beside the door as a secondary detail, no people.
- Observed: flowers/path and an empty courtyard are present, but the main house
  is cropped and the potted flowers dominate the foreground. **Chưa đạt**.
- The submitted scene retains `a wide view of one small house beside a footpath`,
  `the entire house and footpath are visible`, `one pot of yellow apricot blossoms
  beside the door` and `without people`. The Tet direction says decorations are
  secondary and preserves wide-view surroundings. The output still misses the
  composition; successful persistence is not counted as an image-quality pass.

![Ca 05: house cropped and flowers dominant](case-05.jpeg)

## Current live acceptance summary

| Case | Scene / preset | Result |
| --- | --- | --- |
| 01 | One berry / none | Đạt |
| 02 | Turtle on rocks / none | Đạt |
| 03 | Single strawberry close-up / spring | Đạt |
| 04 | Santa, airborne reindeer and falling gifts / spring | **Chưa đạt** |
| 05 | Entire house and path / Tet | **Chưa đạt** |
| 06 | Red bicycle and snow / winter | Đạt |
| 07 | Blue gift box with silver bow / Christmas | Đạt |
| 08 | Black cat under a chair / summer | Đạt |
| 09 | Two apples, green left and red right / autumn | Đạt |
| 10 | One antique key on an open book / fairytale | Đạt |
| 11 | Astronaut from behind and a ringed planet / space | Đạt |
| 12 | Continue case 03, change background to light blue | Đạt |

These are observations from earlier authorized live runs, not simulated-provider
results. Production source and preset behavior have not changed since those runs.
The latest two rechecks of 04/05 remain failures and do not replace them with a
more detailed diagnostic prompt. Both limitations remain open for reviewer and
project-owner decisions; do not merge based on the software test count alone.
