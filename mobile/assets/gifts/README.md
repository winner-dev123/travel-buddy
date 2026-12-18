# Chat gifts

Illustrations for the chat gifts (DM-016, SCR-081). They were drawn for Travel Buddy, belong to
the project and have no third-party licence. `wrapped.png` is the box a gift arrives in before
the recipient opens it. The other file names are the gift codes from the API
(`contracts/openapi/openapi.yaml`, `GiftCode`).

| File                | Gift          |
| ------------------- | ------------- |
| `coffee.png`        | Coffee        |
| `postcard.png`      | Postcard      |
| `flowers.png`       | Flowers       |
| `ice_cream.png`     | Ice cream     |
| `cake.png`          | Cake          |
| `boarding_pass.png` | Boarding pass |
| `snow_globe.png`    | Snow globe    |
| `coconut.png`       | Coconut       |
| `wrapped.png`       | Wrapped box   |

The sources are the SVG files in `src/` (256 × 256 view box, transparent background). Each PNG
is that SVG rendered at 384 × 384 px, shown at up to 128 points (sharp, `density` 108,
compression level 9). Draw a new gift in `src/` and render it the same way. Adding one also
needs its code in the API catalog (`Gift` in `backend/app/modules/messaging/domain.py`) and in
`src/features/messages/gifts.ts`.

## Opening effects

`effects/` holds the sprites for the effects that play when a gift is opened
(`src/features/messages/GiftEffectOverlay.tsx`): three petal colours (`petal_blush`,
`petal_pink`, `petal_rose`), two water drops (`drop_blue`, `drop_light`) and two hearts
(`heart_red`, `heart_pink`). Confetti and the splash ripples are drawn as plain shapes. The
sources are in `src/effects/` (64 × 64 view box); each PNG is rendered at 96 × 96 px (sharp,
`density` 108, compression level 9). A new effect also needs its code in the API
(`GiftEffect` in `backend/app/modules/messaging/domain.py`) and in `GIFT_EFFECTS`.

## Opening clips

`opening/` holds the clip that leads each effect (`petals.mp4`, `splash.mp4`, `confetti.mp4`,
`hearts.mp4`): a gold gift box opening on pure black, from the owner's Travel Buddy design
package (`GiftAnimations_24`: `254mH`, `Mrl3v`, `PLJ2T`, `PlaF7`). They belong to the project.
Each is the first five seconds of the package clip, scaled to 360 × 360 px, without audio,
cover art or metadata:

```sh
ffmpeg -i <clip>.mp4 -map 0:v:0 -t 5 -an -vf "scale=360:360:flags=lanczos,format=yuv420p" \
  -c:v libx264 -profile:v main -preset slow -crf 27 -movflags +faststart -map_metadata -1 <effect>.mp4
```

## Gold gifts

`gold/` holds the 24 gold gifts (ADR-0034, amendment "gold gifts"): the eight roses
(`RoseGiftAnimations`) and sixteen keepsakes (`UniqueGiftAnimations`) from the owner's design
package. They belong to the project. Each gift has two files named by its code:

- `<code>.mp4`, the clip it opens with, cut exactly like the opening clips above (first five
  seconds, 360 × 360 px, no audio).
- `<code>.jpg`, its picture: one frame of the clip at 384 × 384 px, chosen where the object is
  whole (`ffmpeg -ss <s> -i <clip>.mp4 -frames:v 1 -vf "crop=iw/<z>:ih/<z>,scale=384:384:flags=lanczos" -q:v 4 -map_metadata -1 <code>.jpg`).

| Code                  | Package clip             | Still at | Crop |
| --------------------- | ------------------------ | -------- | ---- |
| `romance_rose`        | `01_Romance_Rose`        | 3.0 s    | 1    |
| `affection_roses`     | `02_Affection_Roses`     | 3.0 s    | 1    |
| `beauty_rose`         | `03_Beauty_Rose`         | 3.0 s    | 1    |
| `passion_rose`        | `04_Passion_Rose`        | 1.0 s    | 1    |
| `elegance_rose`       | `05_Elegance_Rose`       | 4.9 s    | 1    |
| `tenderness_petals`   | `06_Tenderness_Petals`   | 4.9 s    | 1    |
| `devotion_roses`      | `07_Devotion_Roses`      | 4.9 s    | 1    |
| `admiration_rose`     | `08_Admiration_Rose`     | 4.9 s    | 1    |
| `welcome_key`         | `01_Welcome_Key`         | 3.0 s    | 1    |
| `celebration_trophy`  | `02_Celebration_Trophy`  | 2.5 s    | 1.2  |
| `connection_rings`    | `03_Connection_Rings`    | 4.0 s    | 1.1  |
| `adventure_compass`   | `04_Adventure_Compass`   | 4.9 s    | 1.1  |
| `gratitude_bow`       | `05_Gratitude_Bow`       | 3.0 s    | 1.1  |
| `surprise_orb`        | `06_Surprise_Orb`        | 2.0 s    | 1.8  |
| `peace_lanterns`      | `07_Peace_Lanterns`      | 4.0 s    | 1    |
| `milestone_path`      | `08_Milestone_Path`      | 4.9 s    | 1    |
| `joy_notes`           | `09_Joy_Notes`           | 3.0 s    | 1    |
| `protection_shield`   | `10_Protection_Shield`   | 4.0 s    | 1.1  |
| `discovery_telescope` | `11_Discovery_Telescope` | 2.0 s    | 1    |
| `warmth_flame`        | `12_Warmth_Flame`        | 4.9 s    | 1.1  |
| `unity_converge`      | `13_Unity_Converge`      | 3.0 s    | 1    |
| `freedom_wings`       | `14_Freedom_Wings`       | 2.0 s    | 1.1  |
| `memory_locket`       | `15_Memory_Locket`       | 4.9 s    | 1.1  |
| `hope_seed`           | `16_Hope_Seed`           | 4.9 s    | 1    |

A new gold gift also needs its code in `Gift` (backend) and in `GOLD_ROSES` or `GOLD_KEEPSAKES`
(`src/features/messages/gifts.ts`), with its name in the five locale files.
