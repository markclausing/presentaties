# Vibe Coding — presentatie

Scroll-presentatie in HTML (geen build, geen dependencies). Openen:

```bash
cd vibe-coding && python3 -m http.server 8000   # dan http://localhost:8000
```

Dubbelklikken op `index.html` werkt ook. Alleen de lettertypes (Google Fonts), GitHub-avatars en de "speel live"-knoppen hebben internet nodig.

## Bediening

| Toets | Actie |
|---|---|
| `→` `↓` `spatie` `PgDn` | volgende (werkt ook met een presenter-clicker) |
| `←` `↑` `PgUp` | vorige |
| `1`–`4` / `0` | spring naar hoofdstuk / begin |
| `N` | sprekersnotities (met tijdsindicatie per slide) |
| `T` / `R` | timer starten-pauzeren / resetten. Een hoofdstuk kleurt roze als je over je budget gaat |
| `L` | game op de huidige slide live spelen (iframe) |
| `F` | volledig scherm |
| `?` | hulp |

Klik op een screenshot om in te zoomen. Op de WebTrack-slide kun je de voor/na-slider slepen.

## Gameplay-video's

Alle game-slides hebben een video in `assets/video/` (de screenshots zijn de terugval). Opnieuw opnemen:

```bash
node tools/record-games.mjs                     # alles
node tools/record-games.mjs websoccer webtype   # alleen deze
```

De games moeten in `~/Development/<naam>` staan; de tool start zelf hun servers. Voor Prompt Machina moet `pnpm dev` draaien in `~/Development/PHK-RPG` (Vite-adres via `PHK_URL`, standaard `http://localhost:5174/`; staat Vite op een andere poort, bijvoorbeeld 5173, geef die dan mee). Die video heeft vier delen: het titelscherm, de winkelstraat, de Cinder King als eindbaas en een gesprek met Del. Eén deel opnieuw opnemen (om te testen): `PHK_DELEN=eindbaas node tools/record-games.mjs phk`.

WebWar (`node tools/record-games.mjs webwar`) laat een speler aan het werk zien, met de muis in beeld: boeren delven goud en hakken hout, de speler zet een boerderij neer, en dan valt een groepje van het Maanhof de houthakkers aan. De speler zoomt uit, schuift de camera naar de aanval (de muis tegen de rand, zoals in het spel), zoomt in en stuurt de Kampioen en een paar soldaten erop af. De tool serveert de game zelf met `python3 -m http.server`. Met `GPU=1` draait hij op de echte GPU in plaats van headless.

Hoe het werkt: Chrome draait de game met een nepklok (`tools/recorder.mjs`). Per videoframe gaat de tijd 1/30 s vooruit, wordt één frame getekend en gefotografeerd, en ffmpeg maakt er een mp4 van. Daardoor loopt de video vloeiend, hoe traag de rendering ook is. WebSoccer spoelt vooruit tot er een doelpunt valt en spoelt dan terug (de simulatie is deterministisch). Article 5 en Prompt Machina gebruiken de echte GPU, dus er verschijnt kort een Chrome-venster.

Een screenshot bevat de echte muiscursor niet. `rec.cursor()` tekent daarom een cursor in de pagina die de muisevents volgt en van vorm wisselt met de CSS-cursor eronder (pijl, zwaard boven een vijand, vizier bij een spreuk); een klik geeft een korte kring. `rec.glide(x, y, frames)` beweegt de muis met een lichte boog; met `{ drag: 'left' }` sleep je een selectiekader en met `{ wheel: 120 }` draait onderweg het muiswiel (positief is uitzoomen).

## Ongebruikte beelden

In `assets/img` staan nog `prompt-start`, `instructies-md`, `endorfine`, `architecture`, `arch-viewer` en `vc-icon` uit de oude deck, en `regie-agent` en de app-evolutie na 10, 15 en 20 avonden (`vc10-*`, `vc15-*`, `vc20-*`) uit de vorige versie. Handig als je meer screenshots van de workflow wilt toevoegen.
