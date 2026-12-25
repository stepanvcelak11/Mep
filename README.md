# Mep

Offline mapa a navigace pro chůzi, běh, kolo a auto. Běží v prohlížeči jako PWA. Mapy, výpočet tras, výšky, hledání i jízdní řády jsou uložené v telefonu, takže po stažení oblasti už internet není potřeba.

Bez reklam, účtů a placených funkcí. Trasy a záznamy telefon neopouští. Jediná výjimka je hlídač počasí: s internetem posílá službě Open-Meteo středy asi 5km čtverců podél trasy. Vypneš ho v Nastavení.

## Zprovoznění

### 1. Zapni web (jen jednou)

1. Na GitHubu v tomto repozitáři otevři **Settings → Pages** a u **Source** vyber **GitHub Actions**.
2. Otevři záložku **Actions → Aplikace → Run workflow**.
3. Až běh doběhne, najdeš aplikaci na `https://<uživatel>.github.io/<Repozitář>/`.

Aplikace se nasadí za pár minut. Mapy Česka a Evropy vyrábí zvlášť workflow **Mapy**, poprvé to trvá i hodinu a na web se doplní samy. Mapy Česka se obnovují každé pondělí, evropské silnice jednou za měsíc.

### 2. Nainstaluj aplikaci

**Android (Chrome):** otevři adresu, menu ⋮ → **Přidat na plochu** → **Nainstalovat**.

**iPhone (Safari, iOS 16.4 a novější):** otevři adresu, tlačítko **Sdílet** → **Přidat na plochu**. Mapy stahuj až v aplikaci spuštěné z plochy. Safari a ikona na ploše mají oddělená úložiště.

### 3. Stáhni mapy

S internetem je celá Evropa podrobná hned, bez stahování: ulice, domy, čísla popisná, pěšiny. Navigace, hledání ulic a provoz bez signálu ale potřebují mapu v telefonu. Otevři **Menu → Offline mapy**:

| Možnost | Kdy |
| --- | --- |
| **Podrobné Česko** | Jedním klepnutím místo, kde jsi, okolí 40 km, nebo celé Česko. Přerušené stahování příště naváže. |
| **Vlastní výřez / Stáhnout okolí** | Kdekoli v Evropě, čtverec 8 až 40 km. Krajinu a domy vezme hotové, cesty a místa z OpenStreetMap a mapu složí telefon sám. |
| **Silnice a MHD** | Silnice Česka a Evropy pro auto, jízdní řády Brna a Prahy. |
| **Ze souboru** | Mapa `.mep` od kamaráda, nebo jízdní řády jakéhokoli města jako GTFS `.zip`. |

Načítání nestažené mapy z internetu vypneš v **Nastavení → Mapa z internetu**.

Pro auto po Evropě si stáhni **Evropa – hlavní silnice**. Pokud máš u startu a cíle i podrobnou mapu, trasa na sebe navazuje.

### 4. Ověř, že to jede offline

Zapni letadlový režim, aplikaci úplně zavři a znovu otevři z plochy. Vyhledej ulici a naplánuj trasu. GPS funguje i v letadlovém režimu.

### Jízdní řády pro jiné město

Najdi GTFS dopravce (hledej „město GTFS“ nebo [Mobility Database](https://mobilitydatabase.org)), stáhni `.zip` do telefonu a nahraj ho přes **Vybrat soubor**. V Trase pro chůzi se pak zpřístupní **Zahrnout MHD**. Řády celých států nahrávej raději přes počítač (viz níže), telefonu by nemusela stačit paměť.

## Přesnější poloha

Zapnuto od začátku, vypíná se v **Nastavení → Poloha**. Výpočty jsou převzaté z QTRIGu a doplněné o filtr pro pohyb (`src/core/precise.ts`):

- **Skok GPS** u budovy se pozná podle počtu kroků. Místo něj poloha pokračuje podle kroků a kompasu.
- **Stání** se průměruje: medián, vyřazení hrubých chyb (MAD), váha podle přesnosti a doby stání.
- **Pohyb** vyhlazuje Kalmanův filtr, který používá i rychlost z GPS.
- **Kompas** má opravu na magnetickou deklinaci pro celou Evropu (WMM2025).
- **Tady stojím:** klepni do mapy tam, kde opravdu jsi. Oprava platí 10 minut nebo 100 metrů.

iPhone se při prvním klepnutí na polohu zeptá na pohyb a orientaci. Bez povolení funguje všechno kromě kroků a kompasu.

## Hlídač počasí

S internetem stáhne předpověď a porovná ji s tím, kde na trase v kterou chvíli budeš. Řekne, za jak dlouho začne pršet, kde tě to zastihne a kdy vyrazit, aby to vyšlo v suchu. Během navigace a záznamu předpověď obnovuje a ozve se, když přibude déšť. Offline použije předpověď uloženou nejvýš před 12 hodinami.

## Stopař, plány a statistiky

- **Stopař:** Menu → **Zaznamenat trasu**. Nahrává cestu, vzdálenost, čas v pohybu, tempo a převýšení. Po uložení ukáže výškový profil, rychlost po trase, jednotlivé kilometry a zastávky.
- **Výpadky GPS:** když telefon v kapse přestane posílat polohu, zůstane v záznamu rovná čára. Po uložení ji jedním klepnutím doplníš cestou ze stažené mapy, původní záznam jde kdykoli vrátit.
- **Trasy na příště:** naplánovanou trasu uložíš hvězdičkou. Později ji upravíš, vybereš den a čas, uvidíš předpověď na ten den a připomínku si přidáš do kalendáře telefonu. Den předem se trasa ukáže na úvodní obrazovce.
- **Cesty v barvě režimu:** pěšky a při běhu vystoupí pěšiny klidnou hnědou, na kole cyklostezky zeleně, v autě dálnice modře. Vypneš to ve **Vzhledu → Zvýraznit cesty pro režim**.
- **Bez mapy a s překlepy:** města Evropy a obce Česka najdeš i bez stažené mapy a rovnou si stáhneš jejich okolí. Hledání odpustí jedno až dvě špatná písmena.
- **V MHD:** navigace odpočítává zastávky a před výstupem řekne „Příští zastávka… Tam vystupte.“ Cestou na zastávku ukazuje, za kolik minut to jede, a když ti spoj ujede, najde další.
- **Trasy odjinud:** Menu → **Nahrát soubor** vezme GPX, KML, KMZ, TCX i GeoJSON.
- **Co je poblízku:** v hledání klepni na Voda, WC, Jídlo, Obchod, Lékárna, Zastávka a další. Ukáže nejbližší místa ve stažených podrobných mapách. Jídlo, obchody a bankomaty mají až mapy stažené po 25. 12. 2026.
- **Odkaz z jiné mapy:** zkopírovanou adresu z Mapy.com, Google, Apple nebo OSM vlož do hledání. Funguje i offline, kromě zkrácených odkazů.
- **Klepni a jdi:** klepnutí kamkoli do mapy rovnou nabídne **Navigovat sem**.
- **Domů a do práce:** klepni do mapy (nebo místo najdi) a zvol **Tady bydlím** nebo **Tady pracuju**. Pak jsou první v hledání.
- **Trasa z GPX:** když z ní sejdeš, šipka ukáže směr zpátky a vzdálenost.
- **Statistiky:** týdenní cíl v kilometrech a součty za týden, měsíc, rok i celkem, zvlášť pro každý pohyb. K tomu rekordy včetně nejrychlejšího 1, 5 a 10 km v běhu.
- Staré záznamy z hodinek nebo z Mapy.com nahraješ jako GPX a započítají se taky.

## Vzhled

**Menu → Vzhled:** barva aplikace, tvar panelů, denní a noční režim, větší písmo. Ukazatel polohy může být šipka, kapka, autíčko, emoji nebo vlastní fotka, s vlastní barvou a velikostí.

## Omezení

- **Displej musí svítit.** Webová aplikace nedostává polohu na pozadí. Při navigaci a záznamu proto Mep nenechá displej zhasnout. Baterii šetří černá obrazovka (měsíček v navigaci).
- **Trasa pro chůzi, běh a kolo potřebuje podrobnou mapu po celé délce.** Může jich být víc, jen se musí aspoň kousek překrývat. Na rozhraní nemusí být úplně nejkratší. Okruh a MHD se počítají v jedné oblasti.
- **Předpověď deště** je model, ne radar. Přeháňky trefí spíš na půlhodiny než na minuty.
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

**Tři úrovně mapy.** `full` (všechno; Česko je rozdělené na překrývající se díly podle `tools/grid.ts`), `roads` (silnice jednoho státu), `main` (hlavní tahy celé Evropy). Podrobnější vždy překryje hrubší. Co v telefonu není, čte se z webu: Česko po kouscích ze stejných dílů, zbytek Evropy z [OpenFreeMap](https://openfreemap.org) přeložený do stejného stylu (`src/map/openmap.ts`).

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

Mapa © přispěvatelé [OpenStreetMap](https://www.openstreetmap.org/copyright), licence ODbL. Podrobná mapa mimo Česko: [OpenFreeMap](https://openfreemap.org) © [OpenMapTiles](https://openmaptiles.org). Výšky: [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/). Přehled Evropy: Natural Earth. Počasí: [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). Magnetické pole: WMM2025 (NOAA). Písmo: Noto Sans (OFL).
