# Interactive Globe and Air Guitar

## Product direction

Build a **3D globe children can explore** as the first product. Spin Earth, choose a continent or region and open a short discovery panel about the people, places and wildlife there. Make it work with a tap or a click, then add camera controls for a hands-in-the-air TV session.

**Air Guitar** is the second experience. Children adjust virtual strings, pluck them, hear the pitch and see the note. Chord play follows once that interaction feels responsive. A later composing mode can listen to a short hum and offer a few musical directions to try.

The existing Gesture Globe v0.1.0 already provides a rotating Earth, its NASA texture, a browser camera adapter, a hand-tracking overlay, and a replay mode. V1 adds geographic selection, learning content, touch controls and a TV-friendly layout. Both experiences can reuse the camera adapter and permission flow. [Existing Drive project](https://drive.google.com/drive/folders/1yr8JLz85fudvo2e5eby-SikT_4t8et3U)

## 1. Globe Explorer

### V1 experience

1. Earth opens centred and easy to recognise. Drag on the globe to rotate east–west or tilt north–south. Tap or click a visible land area to select it.
2. The selected region lights up. A panel opens alongside the globe on a laptop or TV, or below it on a tablet in portrait. The globe stays visible and the selection stays highlighted.
3. The panel starts with one unusual question and offers **Language, Culture, Food, Wildlife and Climate**. Each category gets one short, place-specific fact. A quick reveal question gives the child something to try.
4. Close the panel to continue from the same viewpoint, or use one of six named region buttons to jump elsewhere. The buttons also work with a keyboard and help with islands or small click targets.

```mermaid
flowchart TD
    input{"How do you select?"}
    input -->|"Tap or click land"| map["Resolve visible map location"]
    input -->|"Choose a region button"| pick["Look up region by ID"]
    map --> match{"Land region found?"}
    match -->|"Yes"| panel["Highlight region and open discovery panel"]
    match -->|"Ocean or sky"| resume["Keep exploring"]
    pick --> panel
    panel -->|"Close"| resume
```

### Six starter regions

| Region | Opening question | First place to research |
| --- | --- | --- |
| Africa | Why do some people on either side of a border speak the same language? | Kiswahili in East Africa |
| Asia | What might a New Year meal tell you about a place? | Washoku and New Year in Japan |
| Europe | How can a city have more than one language on its signs? | Brussels, Belgium |
| North America | Where do monarch butterflies spend the winter? | Central Mexico |
| South America | What lives in the Amazon's rivers? | Amazon river dolphins |
| Oceania | What connects a star cluster, an earth oven and a coral reef? | Aotearoa New Zealand and north-eastern Australia |

Use six selectable learning panels at launch. Keep Antarctica visible and labelled on the globe, with a discovery panel as the next content addition. Oceania is the discovery region for Australia, Aotearoa New Zealand and Pacific islands. The starter examples are editorial prompts. Verify and credit each fact as it goes into the app.

### Example panel for the first build

**Oceania · From stars to sea**

| Category | Child-facing copy |
| --- | --- |
| Language | In te reo Māori, **kia ora** is a way to say hello. It can also mean thank you. [Te Aka Māori Dictionary](https://maoridictionary.co.nz/search?keywords=kia+ora) |
| Culture | In Aotearoa New Zealand, the appearance of the **Matariki** star cluster in midwinter marks the start of a new year for many Māori. [Manatū Taonga](https://www.mch.govt.nz/engagement-maori/matariki) |
| Food | A **hāngī** is a traditional Māori way to cook food using heated stones in an earth oven. [Te Ara](https://teara.govt.nz/en/maori-foods-kai-maori/page-2) |
| Wildlife | Green sea turtles use parts of Australia's **Great Barrier Reef** for feeding and nesting. [Smithsonian Ocean](https://ocean.si.edu/ocean-life/invertebrates/great-barrier-reef-australia) |
| Climate | **Darwin**, in northern Australia, is warm for much of the year and has a wet season and a dry season. [Bureau of Meteorology](https://www.bom.gov.au/resources/learn-and-explore/climate-knowledge-centre/australian-climate-zones) |

**Try it.** Find Aotearoa New Zealand for the star story. Then find Australia's north-east coast for the reef story. During the first build, each example can highlight its location with a single place marker.

### Map layers and content structure

| Layer | V1 decision | How it grows |
| --- | --- | --- |
| Earth surface | Reuse the existing 2:1 NASA Blue Marble texture and shaded sphere. | Add alternate textures through an asset manifest, such as seasonal imagery. [NASA Blue Marble](https://science.nasa.gov/earth/earth-observatory/blue-marble-next-generation/base-map/) |
| Selectable geography | Prepare simplified continent and region multipolygons from Natural Earth 1:110m geography. Review islands, transcontinental assignments and the ±180° seam. Store them as GeoJSON with stable IDs. | Add country and place layers underneath the same region IDs. [Natural Earth data](https://www.naturalearthdata.com/downloads/110m-cultural-vectors/110m-admin-0-countries/) · [Terms](https://www.naturalearthdata.com/about/terms-of-use/) |
| Selection | Convert the tapped point on the visible sphere into longitude and latitude using the same orientation and scale as the renderer. Find the matching polygon and show its projected highlight. | Reuse the same selection for tap, mouse and air cursor. Add point markers where tiny islands need larger targets. |
| Learning content | One data record per region with a title, hook, five fact cards and a short reveal. Each fact carries a named place, source and optional media ID. | Add new places, facts and languages through data files. The panel layout stays reusable. |
| Presentation | Large labels, high contrast, short copy and one fact at a time in TV view. Use a dark stage with a bright region highlight for the gesture experience. | Add narration, pronunciation and topic layers once the first session works. |

Suggested repo structure for the new data is `data/geography/regions.geojson`, `data/discovery/regions/<region-id>.json` and `assets/manifest.json`. Regions join by stable ID, for example `oceania`. A fact record uses `id`, `topic`, `placeName`, `coordinates` (longitude, latitude), `text`, `sourceUrl`, `reviewedOn` and optional `mediaId`. The media manifest stores paths, alt text, credits and licence terms. A build check verifies that each selectable region has content, every fact has a source and every media ID resolves.

### Laptop, tablet and TV

| Setup | Where the app runs | How children interact |
| --- | --- | --- |
| Laptop with TV | Run in the laptop browser and mirror to the TV by HDMI for the first test. Put the laptop camera near the TV line of sight and aim it at the player. | Mouse or trackpad for the first pass. With camera enabled, hands control the on-screen cursor. |
| Tablet with TV | Run in the tablet browser, mirror through an adapter or display method supported by the exact tablet, and face the tablet camera towards the player. | Touch on the tablet, or use its camera while looking at the TV. [Apple iPad cable and display example](https://support.apple.com/en-gb/guide/ipad/ipadf1276cde/26/ipados/26) |

For a tablet served from another device, use an HTTPS address for camera mode. The browser asks for camera permission on the laptop or tablet running the app. Allow for a text-size and glare check from the sofa. Assess the wired path first so display latency can be separated from tracking latency. [Browser camera permissions](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)

**First camera interaction.** Point to position the air cursor, pinch to grab, move a held pinch to rotate, and release over a region to select if the hand stayed nearly still. A visible cursor and target highlight show what will open. Once the hand moves beyond the drag threshold, the release ends the rotation. Losing the hand cancels the active grab. Start with one hand before bringing back the existing two-hand resize for TV play.

## 2. Air Guitar

### Strings, notes and chords

| Mode | Player action | Result |
| --- | --- | --- |
| Play a note | Pinch and drag a string's movable end to change the vibrating length, release to lock it, then sweep a finger across it. | Hear a pluck, see the string vibrate and read the detected pitch label, such as C, C♯, D or D♯. |
| Play a chord | Choose a chord shape or set several strings to different notes, then strum across them. | Hear the combined notes and see the chord name when the played notes match a supported chord. For example, C, E and G form C major. [Ableton, major triads](https://learningmusic.ableton.com/chords/major-triads.html) |
| Compose with a hum | Start a short listening session, hum a phrase and try suggestions alongside a plucked note or chord. | Hear two or three candidate next notes or chords. Tap to audition and keep the one that sounds right. |

For the first playable instrument, prototype **one adjustable string** with drag and pluck, then expand to a six-string layout once the gesture works. Keep virtual tension fixed so a shorter effective length gives a higher pitch. Snap the frequency to a nearby semitone with a stable note label. Use pluck speed for volume and attack, so moving faster does not change the selected note. The app already knows the pitch it generates. It can display that pitch directly, and identify supported chords from a group of played notes. [UNSW, vibrating strings](https://www.phys.unsw.edu.au/jw/strings.html)

For the air pluck, detect a fingertip crossing the finite string segment at sufficient speed, play once per crossing, and let it re-arm after the finger clears the string. Keep a touch, mouse and keyboard equivalent. Use synthesised strings through Web Audio initially. An explicit **Enable sound** control starts the audio context before the first air gesture. [Web Audio API](https://developer.mozilla.org/en-US/docs/Web/API/AudioContext)

**Hum and suggest.** With a separate microphone opt-in, estimate a single vocal pitch at a time, keep stable voiced segments and turn them into note-and-duration events. Use the recent melody and the last played chord to rank a small set of suggestions from a chosen or likely key. If the hum is unclear, ask for one short retry or let the player choose a key. Show suggestions as options, with a short playback preview. Process the audio locally and keep only the note sequence in memory for the session. TV speaker bleed should be part of testing. A first pass can listen while the app's playback is paused. [Microphone permission](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)

## Asset and input checklist

| Input or asset | Status | Needed for |
| --- | --- | --- |
| NASA Earth JPEG, globe renderer and synthetic replay | Already in v0.1.0 | Globe base and browser smoke test |
| Region multipolygons, display names and representative viewpoints | Prepare from Natural Earth and review region assignments | Six interactive map targets and their highlights |
| Thirty sourced micro-facts, six hooks, six reveal questions and any needed location pins | Draft and review. The Oceania example supplies the first five facts. | Six discovery panels |
| Six lead visuals and optional category visuals | Source or create, with credit, licence and alt text. Include culturally specific captions. | Recognition and curiosity from the sofa |
| One laptop, one tablet, TV, suitable cable or adapter, and webcam if the built-in angle is poor | Confirm the actual device models and test the display and permissions | TV and tablet acceptance |
| Camera landmark replay examples for pointing, grabbing, selecting and plucking | Extend the existing synthetic fixture. Optionally collect live observations without retaining camera footage. | Regression tests for both experiences |
| String anchors, pitch mapping, pluck thresholds, chord-note table and a synthesised sound | Create as versioned instrument settings and test samples | Air Guitar playable prototype |
| Short labelled hum phrases, microphone permission and key/chord suggestion rules | Prepare after note and chord play work. Use synthetic or deliberately recorded adult samples for development. | Compose mode |

Start with one landscape image per region, cropped for the panel and compressed for tablets. Wikimedia Commons can help source geography and wildlife photos. Check each image's reuse terms and credit before bundling. Use the climate card for typical local conditions and the wet/dry or summer/winter comparison. A future live weather card can use the selected place's coordinates and show when its forecast was updated. [Wikimedia Commons reuse guide](https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia)

## Build order and acceptance

| Stage | Deliverable | Pass check |
| --- | --- | --- |
| Globe v1.0 · one region end to end | Extend the globe with rotation, hit testing, highlight and the Oceania panel. | On a laptop and tablet, select Oceania by touching land or using its button. The panel opens and closing it preserves the globe position. |
| Globe v1.0 · six-region release | Add the remaining regions, facts, place markers and accessible controls. | Each region opens correctly from the globe and the list. Test ocean taps, drag release, the longitude seam, rotation to the far side and keyboard navigation. A child can find and reveal a fact from the sofa. |
| Globe v1.1 · camera and TV pilot | Add an air cursor, pinch-to-select and rotation, plus a camera toggle. | Trial the actual laptop/TV and tablet/TV setups. As an initial target, complete at least 8 of 10 deliberate selections with no more than one accidental selection in a one-minute free exploration. |
| Air Guitar · playable strings | Make one string respond immediately to length and pluck, then add six strings and supported chords. | A shorter string plays a higher note. One clean crossing triggers one note. A strummed supported triad is labelled correctly. Check perceived response over the TV connection. |
| Air Guitar · compose pilot | Add a hum input and candidate suggestions. | A clear test phrase yields stable notes and playable suggestions. Unclear audio prompts a retry or key choice. Closing the session stops the microphone. |

The first implementation milestone is **one region that feels complete on a TV**. Validate the interaction and the reading experience there, then apply the same map and panel structure to the other five. Keep the Globe Explorer and Air Guitar as separate routes or feature modules so either can be improved and shipped independently.
