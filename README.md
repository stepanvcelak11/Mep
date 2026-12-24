# Mep

Offline mapa a navigace pro chůzi, běh, kolo a auto. Běží v prohlížeči jako PWA. Mapy, výpočet tras, výšky, hledání i jízdní řády jsou uložené v telefonu, takže po stažení oblasti už internet není potřeba.

Bez reklam, účtů a placených funkcí. Poloha ani trasy telefon neopouští.

## Zprovoznění

### 1. Zapni web (jen jednou)

1. Na GitHubu v tomto repozitáři otevři **Settings → Pages** a u **Source** vyber **GitHub Actions**.
2. Otevři záložku **Actions → Mapy a nasazení → Run workflow**.
3. Až běh doběhne, najdeš aplikaci na `https://<uživatel>.github.io/<Repozitář>/`.

První běh trvá déle, protože stahuje data celé Evropy. Další ho používají z mezipaměti. Mapy Česka a jízdní řády se samy obnovují každé pondělí, evropské silnice jednou za měsíc.

### 2. Nainstaluj aplikaci

**Android (Chrome):** otevři adresu, menu ⋮ → **Přidat na plochu** → **Nainstalovat**.

**iPhone (Safari, iOS 16.4 a novější):** otevři adresu, tlačítko **Sdílet** → **Přidat na plochu**. Mapy stahuj až v aplikaci spuštěné z plochy. Safari a ikona na ploše mají oddělená úložiště.

### 3. Stáhni mapy

V aplikaci otevři **Menu → Offline mapy a jízdní řády**. Možnosti jsou tři:

| Co | K čemu |
|---|---|
| **Stáhnout okolí** | Kdekoli v Evropě. Vybereš čtverec 8, 15 nebo 25 km a telefon si mapu vyrobí sám z OpenStreetMap. |
| **Připravené oblasti** | Větší celky vyrobené předem: Česko pro auto, města, hory, hlavní silnice Evropy, MHD Brno a Praha. |
| **Ze souboru** | Mapa `.mep` od kamaráda, nebo jízdní řády jakéhokoli města jako GTFS `.zip`. |

Pro auto po Evropě si stáhni **Evropa – hlavní silnice**. Pokud máš u startu a cíle i podrobnou mapu, trasa na sebe navazuje.

### 4. Ověř, že to jede offline

Zapni letadlový režim, aplikaci úplně zavři a znovu otevři z plochy. Vyhledej ulici a naplánuj trasu. GPS funguje i v letadlovém režimu.

### Jízdní řády pro jiné město

Najdi GTFS dopravce (hledej „město GTFS“ nebo [Mobility Database](https://mobilitydatabase.org)), stáhni `.zip` do telefonu a nahraj ho přes **Vybrat soubor**. V Trase pro chůzi se pak zpřístupní **Zahrnout MHD**. Řády celých států nahrávej raději přes počítač (viz níže), telefonu by nemusela stačit paměť.

## Omezení

- **Displej musí svítit.** Webová aplikace nedostává polohu na pozadí. Při navigaci a záznamu proto Mep nenechá displej zhasnout. Baterii šetří černá obrazovka (měsíček v navigaci).
- **Trasa pro chůzi, běh a kolo musí ležet v jedné stažené oblasti.** Přes hranice oblastí navazuje jen auto.
- **Dopravní situaci aplikace nezná**, protože je offline. MHD jede podle řádu bez zpoždění.
- **Jízda MHD se kreslí rovně** mezi zastávkami.
- Na iPhonu může systém data smazat, když dojde místo. Důležité trasy si zálohuj.

## Architektura

```
OpenStreetMap ─┐                        ┌─ dlaždice PMTiles ─→ MapLibre
Výšky (AWS) ───┼─→ src/core/builder ─→ .mep ─ graf ──────────→ router (A*)
               │   (telefon i GitHub)   ├─ výšky ────────────→ profil, vrstevnice
               │                        └─ index ────────────→ hledání
GTFS ──────────┴─→ src/core/transit ──→ .mep ─ jízdní řád ──→ RAPTOR + router
```

| Složka | Obsah |
|---|---|
| `src/core/` | Logika bez závislosti na prohlížeči: generátor map, router, MHD, hledání, GPX |
| `src/worker/` | Web Worker: spojuje enginy, ukládá balíčky do OPFS, stahuje z Overpass |
| `src/map/` | Styl mapy, barevná schémata, vrstvy, čtení dlaždic z telefonu |
| `src/app/` | Stav, GPS, navigace, hlas, záznam, knihovna |
| `src/ui/` | Obrazovky (Preact) |
| `tools/` | Výroba balíčků na počítači a v GitHub Actions |
| `packs/regions.json` | Seznam připravených oblastí |

**Proč vlastní router místo WASM.** Potřebujeme profily, zákazy odbočení, okruhy a dosah k zastávkám. To zvládne pár set řádek nad typovanými poli, výpočet trvá desítky milisekund a data jsou několikrát menší než u Valhally.

**Proč OPFS.** Čte soubor po kouscích, takže se velká mapa nenačítá do paměti. Zapisuje se přes `SyncAccessHandle`, který umí i starší Safari.

**Tři úrovně mapy.** `full` (všechno, město nebo pohoří), `roads` (silnice jednoho státu), `main` (hlavní tahy celé Evropy). Podrobnější vždy překryje hrubší.

## Vývoj

```bash
npm install
npm run dev      # http://localhost:5173
npm test
npm run build
```

Vlastní oblast z výřezu OSM (třeba z [Geofabriku](https://download.geofabrik.de)):

```bash
npm run pack -- --in jihomoravsky.osm.pbf --id vranov --name "Vranov" --bbox=15.7,48.8,16.0,49.0
npm run transit -- --in gtfs.zip --id mhd-ostrava --name "MHD Ostrava"
npm run catalog
```

Další oblast nebo město do nabídky přidáš řádkem v `packs/regions.json`.

## Zdroje dat

Mapa © přispěvatelé [OpenStreetMap](https://www.openstreetmap.org/copyright), licence ODbL. Výšky: [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/). Přehled Evropy: Natural Earth. Písmo: Noto Sans (OFL).
