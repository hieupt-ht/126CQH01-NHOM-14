# Review: seasonal and themed image styles

**CONFIRMED — 12/12 live acceptance cases now have passing evidence.**
The owner authorized further local diagnosis of cases04/05 and publication once
all12 cases passed. The latest accepted04 shows airborne Santa/reindeer with
antlers on the animals and detached falling gifts without suspension strings.
The latest accepted05 shows the main house within the frame, a visible footpath,
a small pot of yellow apricot blossoms beside the door and no people.

Nine authorized FLUX calls were used in this follow-up: eight acceptance runs
(two for04, six for05) and one separately labelled no-preset diagnostic. Every
acceptance run kept the original prompt, selected preset and `auto` aspect ratio,
in a new conversation without reference images. The diagnostic does not replace
an acceptance case. No more FLUX calls were made after both cases passed.

The ten earlier passing cases retain their evidence: their protected meaning
units and preset output are unchanged. Case04 was rechecked after its glossary
changes; later changes only matching05 do not alter04. The generic full-subject
framing instruction does not match the other eleven acceptance cases.

New output images, local IDs, full prompts/reports, logs and database exports
remain local at the owner's request. **The two JPEGs below are the historical
v9 failures from the initial draft review, not the new passing outputs.** They
were published in the earlier explicitly authorized review and have not been
replaced. They contain no application UI, account details or image metadata.
The PR remains draft; no merge is authorized.

## Historical ca04 — Mùa xuân — Chưa đạt on v9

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

## Historical ca05 — Tết Việt Nam — Chưa đạt on v9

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
| 04 | Santa, airborne reindeer and falling gifts / spring | Đạt — new original-case run |
| 05 | Entire house and path / Tet | Đạt — new original-case run |
| 06 | Red bicycle and snow / winter | Đạt |
| 07 | Blue gift box with silver bow / Christmas | Đạt |
| 08 | Black cat under a chair / summer | Đạt |
| 09 | Two apples, green left and red right / autumn | Đạt |
| 10 | One antique key on an open book / fairytale | Đạt |
| 11 | Astronaut from behind and a ringed planet / space | Đạt |
| 12 | Continue case 03, change background to light blue | Đạt |

These are observations from authorized live images, not simulated-provider
results. They establish the outcome of those samples, not a guarantee that every
future model output will follow the same constraints. Job success alone is not
counted as an image-quality pass.

The final implementation clarifies released gifts and animal-relative antlers,
potted-flower relationships, yard rather than enclosed courtyard, and complete
wide-view framing. Tet decoration is shorter and secondary. A no-preset diagnostic
also cropped the house, so the preset is not claimed as the sole cause. Regression
tests cover missing translation codes, explicit lowering on ropes, family portraits,
wide complete subjects versus close-ups/negations/quoted lettering, and reference
provenance for new conversations and continuation.
