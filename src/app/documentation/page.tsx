import Link from 'next/link';
import SiteNav from '@/components/Homepage/SiteNav';
import { pageMetadata, SITE_PUBLISHER } from '@/config/site';
import { modelDocRows, modelSourceText } from '@/utils/models/docs';
import { DocsBody, type DocsSection } from './DocsBody';
import styles from './documentation.module.css';

export const metadata = pageMetadata('/documentation');

const SECTIONS: DocsSection[] = [
  { id: 'start', label: 'Start here' },
  { id: 'dashboard', label: 'The dashboard' },
  { id: 'map', label: 'The interactive map' },
  { id: 'layers', label: 'Map layers' },
  { id: 'timeline', label: 'Timeline and playback' },
  { id: 'tools', label: 'Map tools' },
  { id: 'volume', label: 'Radar volume' },
  { id: 'split', label: 'Split view' },
  { id: 'nexrad', label: 'Station radar and TVS' },
  { id: 'models', label: 'Models' },
  { id: 'alerts', label: 'NWS alerts' },
  { id: 'cells', label: 'Storm cells' },
  { id: 'keys', label: 'Keyboard shortcuts' },
  { id: 'sources', label: 'Data sources' },
];

const SHORTCUTS: Array<[keys: string[], does: string]> = [
  [['M'], 'Open or close Map layers'],
  [['/'], 'Open Map layers and search'],
  [['H'], 'Open or close Models'],
  [['A'], 'Open or close Active alerts'],
  [['S'], 'Open or close split view'],
  [['V'], 'Vertical profile tool'],
  [['B'], '3D volume tool'],
  [['←', '→'], 'Step back or forward one frame'],
  [['N'], 'Back to now'],
  [['Space'], 'Play or pause, with the timeline focused'],
  [['Home', 'End'], 'First or last frame, with the timeline focused'],
  [['Esc'], 'Close the front window, the tool fan or a drawing in progress'],
];

const MODEL_DATASETS = modelDocRows();

const DATA_SOURCES: Array<[data: string, source: string]> = [
  ['Alerts', 'National Weather Service'],
  ['Radar mosaic', 'NOAA MRMS'],
  ['Station radar', 'NEXRAD Level III for finished scans, Level II for the scan arriving, TDWR Level III, through Unidata on AWS'],
  ['TVS', 'NWS Level III TVS product'],
  ['Satellite', 'NOAA GOES-East and GOES-West'],
  ['Models', modelSourceText()],
  ['Outlooks', 'Storm Prediction Center, Weather Prediction Center'],
  ['Observations', 'METAR, CoCoRaHS, local storm reports, NOHRSC snow'],
  ['Tropical', 'National Hurricane Center'],
  ['Storm cells', 'EdgeWARN automated analysis'],
];

const Keys = ({ keys }: { keys: string[] }) => <>{keys.map((key, index) => <span key={key}>{index > 0 && ' '}<kbd>{key}</kbd></span>)}</>;

export default function Documentation() {
  return (
    <main className={`ew-home ${styles.page}`}>
      <SiteNav />
      <div className={styles.content}>
        <header className={styles.intro}>
          <h1 className={styles.title}>Using EdgeWARN</h1>
          <p>How the dashboard and the interactive map work, what each layer shows, and where the data comes from.</p>
        </header>

        <DocsBody sections={SECTIONS}>
          <article className={styles.article}>
            <section id="start">
              <h2>Start here</h2>
              <p>
                EdgeWARN has two views. The <a href="#dashboard">dashboard</a> is a briefing for one place: conditions
                now, alerts, and the hours and days ahead. The <a href="#map">interactive map</a> is the full picture:
                radar, satellite, storm cells, alerts, outlooks and forecast models on one time-aware map.
              </p>
              <p>
                Official warnings are National Weather Service products. EdgeWARN shows them and adds its own automated
                analysis, such as storm cell tracking. When a warning is in force, follow the NWS and your local
                authorities.
              </p>
            </section>

            <section id="dashboard">
              <h2>The dashboard</h2>
              <p>Search for a city or ZIP code at the top, or use your device location.</p>
              <h3>Home</h3>
              <p>
                A warning band sits at the top while an NWS warning covers your location. Below it: current conditions,
                a radar view, the next 12 hours, SPC and WPC outlooks for your area, nearby storms and the week ahead.
              </p>
              <h3>Other pages</h3>
              <ul>
                <li><strong>10 Day Forecast</strong>: daily highs, lows and conditions, with a chart you can step through.</li>
                <li><strong>Hourly Forecasts</strong>: hour-by-hour detail. Choose which widgets show.</li>
                <li><strong>Severe</strong>: warnings in force and the severe and flooding outlooks for the days ahead.</li>
                <li><strong>Heat &amp; Cold</strong>: heat and cold risk by hour, with the peaks in the next 24 hours.</li>
              </ul>
            </section>

            <section id="map">
              <h2>The interactive map</h2>
              <p>
                On a computer, the side rail on the left opens the map&apos;s windows: Map layers, Models, Active alerts,
                Split view, Connection and Settings. Each window floats over the map. Drag it by its title bar, resize
                it from the corner, and press <kbd>Esc</kbd> to close the one in front.
              </p>
              <p>
                Settings holds playback speed, temperature and wind units, the radar value shown under the cursor, map
                resolution and alerts for your location.
              </p>
              <p className={styles.note}>
                On a phone, the same controls open from a drawer at the bottom of the screen, and a compact playback bar
                replaces the timeline.
              </p>
            </section>

            <section id="layers">
              <h2>Map layers</h2>
              <p>
                Open Map layers from the rail or press <kbd>M</kbd>. Press <kbd>/</kbd> to open it with the search box
                ready. Layers are grouped into Radar, Satellite, EdgeWARN, Alerts, Observations, Forecasts &amp;
                Outlooks, and Winter.
              </p>
              <ul>
                <li>
                  A row with chips is a family: one switch turns it on, and the chips choose which product shows. Only
                  one product of a family is on at a time.
                </li>
                <li>Products measured at many heights or temperatures, such as MRMS reflectivity by height, use a slider instead of chips.</li>
                <li>Outlooks that cover several days (SPC convective, WPC excessive rainfall, WSSI) have a chip per day.</li>
              </ul>
              <p>
                Radar comes from MRMS, NOAA&apos;s national mosaic, or from a single NEXRAD or airport radar station (see{' '}
                <a href="#nexrad">Station radar</a>). Satellite is GOES-East or GOES-West, in single
                bands or RGB composites. Pick the satellite and its sector under the active product: CONUS (PACUS, the
                Pacific and western U.S., on GOES-West), Full Disk or the two mesoscale sectors.
              </p>
            </section>

            <section id="timeline">
              <h2>Timeline and playback</h2>
              <p>
                The bar under the map is the timeline. The line in its middle is the playhead: the frame under it is
                the one on the map. Scroll, drag or use the mouse wheel on the bar to move through time. Frames sit on
                a 2-minute grid, so a gap in the data stays visible as a gap.
              </p>
              <ul>
                <li>A frame lights cyan once every time-based layer you have on has data for it.</li>
                <li>Press Play and EdgeWARN first loads every frame, then plays. Press Play again while it loads to stop.</li>
                <li>When a model field is on, forecast hours continue past now in violet. Radar is dimmed there, since it has no future.</li>
              </ul>
              <p>
                Press <kbd>←</kbd> or <kbd>→</kbd> to step one frame. With the timeline focused, <kbd>Space</kbd> plays
                and pauses, <kbd>Home</kbd> and <kbd>End</kbd> go to the first and last frame, and <kbd>N</kbd> goes
                back to now. Elsewhere on the map, <kbd>N</kbd> goes back to now while forecast hours are showing.
              </p>
              <p className={styles.note}>
                NWS alerts always show the newest alerts. They follow the timeline only when you go more than 15 minutes
                back.
              </p>
            </section>

            <section id="tools">
              <h2>Map tools</h2>
              <p>
                All the map tools sit behind the round button at the bottom right. Open it and the tools fan out; the one
                at the front names itself. Turn the fan with the mouse wheel or the arrow keys, or click another tool to
                bring it round, then click the front tool to use it. <kbd>Esc</kbd> closes the fan. A dot on the closed
                button means a tool is on.
              </p>
              <ul>
                <li><strong>Locate me</strong>: centre the map on your location, or set one by hand.</li>
                <li>
                  <strong>Storm path</strong>: drag along a storm&apos;s motion and set its speed in knots. A cone shows
                  where it could be every 5 minutes for the next hour.
                </li>
                <li><strong>Measure</strong>: click two points for the distance between them.</li>
                <li><strong>Range ring</strong>: click the centre, then the edge.</li>
                <li><strong>Vertical profile</strong> and <strong>3D volume</strong>: see <a href="#volume">Radar volume</a>.</li>
              </ul>
            </section>

            <section id="volume">
              <h2>Radar volume</h2>
              <p>
                Two tools look inside a storm. Press <kbd>V</kbd> for a vertical profile and drag a line up to 96 miles
                long across the storm. Press <kbd>B</kbd> for a 3D volume and drag a box up to 96 by 96 miles. Both open
                the Radar volume window, with a Profile tab and a 3D tab.
              </p>
              <ul>
                <li>They read MRMS 3D reflectivity, differential reflectivity (ZDR) and correlation coefficient at 33 heights.</li>
                <li>
                  With a NEXRAD station open, they read that station&apos;s scan instead. Reflectivity reaches 460 km from
                  the radar and dual-pol 300 km. With an airport radar open, they stay on MRMS. A shape wholly outside that range says it is out of range and loads
                  nothing.
                </li>
                <li>Drawing again replaces the old line or box. Closing the window removes both.</li>
                <li>They follow the timeline once you stop on a frame. During forecast hours they show the latest observed scan.</li>
              </ul>
            </section>

            <section id="split">
              <h2>Split view</h2>
              <p>
                Press <kbd>S</kbd> or the Split view button on the rail to put a second map beside the first. The two
                share one camera and one timeline. The left map keeps everything you have on. The right map shows one
                radar, satellite or model layer, plus NWS alerts and storm cells.
              </p>
              <p>
                Use the strip at the top of each side to change its layer. A layer on the left map is unavailable on
                the right, so one product never shows on both. The buttons on the divider swap the sides, link the
                cursor so it shows on both maps with each side&apos;s value, and close the split.
              </p>
            </section>

            <section id="nexrad">
              <h2>Station radar and TVS</h2>
              <p>
                Turn on <strong>NEXRAD Station Radar</strong> in Map layers, then click a station on the map. EdgeWARN
                reads that radar&apos;s raw data directly from NOAA, including the scan it is still sending.
              </p>
              <ul>
                <li>
                  The station card chooses the product (reflectivity, radial velocity, spectrum width, differential
                  phase, correlation coefficient, differential reflectivity) and the elevation angle.
                </li>
                <li>
                  With velocity on, switch between <strong>Radial</strong>, <strong>Storm relative</strong> and{' '}
                  <strong>Shear</strong>. Storm relative takes off the average motion of the storms the radar is
                  tracking; open it to turn the dial or change the speed yourself. Shear shows rotation: yellow to red
                  is cyclonic, blue is anticyclonic.
                </li>
                <li>
                  <strong>Dealias</strong> corrects winds too fast for the radar to measure directly. It can be wrong
                  in the tightest rotation, so turn it off to check the raw velocity before relying on a couplet.
                </li>
                <li>
                  The wind button opens the radar&apos;s <strong>Wind profile</strong>: a hodograph with shear and
                  helicity, and the wind at each height over the last hour. Point at an earlier time to see its
                  hodograph. The radar can&apos;t measure wind near the ground, so 0–1 km values often read low.
                </li>
                <li>While a station is open, MRMS radar is hidden, and the timeline shows the station&apos;s scans instead of 2-minute frames.</li>
                <li>
                  Each scan has a mark per elevation: cyan when it has arrived, amber while it is still arriving, dashed
                  when it does not carry the product. A card shows what is being received, and says when the next scan
                  is late or the station is offline.
                </li>
              </ul>
              <p>
                <strong>TDWR Airport Radar</strong> adds the 45 radars that watch for wind shear beside large airports,
                in violet. They open in the same card. In severe weather they scan the lowest tilt about once a minute,
                in finer detail than NEXRAD but only out to 89 km. Choose <strong>Long-Range Reflectivity</strong> to
                see 417 km. They carry reflectivity and velocity only, and the velocity comes already dealiased, so
                isolated fast winds in it can be errors.
              </p>
              <p>
                The open station&apos;s tornado vortex signatures show for the scan under the playhead:{' '}
                <span className={styles.swatch} data-tone="tvs" aria-hidden="true" />red for a TVS and{' '}
                <span className={styles.swatch} data-tone="etvs" aria-hidden="true" />amber for an elevated TVS. Click
                one for details.
              </p>
            </section>

            <section id="models">
              <h2>Models</h2>
              <p>
                Open Models from the rail or press <kbd>H</kbd>. Choose a dataset, a run and a field, and the forecast
                hours appear on the timeline after now.
              </p>
              <div className={styles.tableWrap}>
                <table>
                  <thead><tr><th scope="col">Dataset</th><th scope="col">New run</th><th scope="col">Forecast</th></tr></thead>
                  <tbody>
                    {MODEL_DATASETS.map(([name, runs, length]) => (
                      <tr key={name}><th scope="row">{name}</th><td>{runs}</td><td>{length}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p>
                Fields are grouped by level (surface, 925 to 250 mb) and by topic (severe, winter and precipitation).
                Probability fields appear alongside their corresponding weather products. Wind fields can show barbs. <strong>Isobars, Highs and Lows</strong> draws
                sea-level pressure every 2 hPa (heavier every 10) and marks pressure centres, on its own or over any field.
              </p>
            </section>

            <section id="alerts">
              <h2>NWS alerts</h2>
              <p>
                Warnings, watches and advisories are drawn in the official NWS colours. Click an area for the full
                alert. Where alerts overlap, <kbd>←</kbd> and <kbd>→</kbd> move between them and <kbd>Esc</kbd> closes
                it.
              </p>
              <p>
                Press <kbd>A</kbd> for the Active alerts window, a list you can filter by event type and severity. Turn
                on <strong>Alert at My Location</strong> in Settings to be told when you are inside an active alert.
              </p>
            </section>

            <section id="cells">
              <h2>Storm cells</h2>
              <p>
                Storm cells are EdgeWARN&apos;s automated tracking of individual storms. Click a cell to open its window:
                ProbSevere probabilities on top, then kinematics, thermodynamics, hail and intensity, each with its
                history over the storm&apos;s life. With the section chips focused, <kbd>←</kbd> and <kbd>→</kbd> switch
                sections.
              </p>
            </section>

            <section id="keys">
              <h2>Keyboard shortcuts</h2>
              <p>These work on the interactive map on a computer, unless you are typing in a field.</p>
              <div className={styles.tableWrap}>
                <table>
                  <thead><tr><th scope="col">Key</th><th scope="col">Does</th></tr></thead>
                  <tbody>
                    {SHORTCUTS.map(([keys, does]) => (
                      <tr key={does}><th scope="row"><Keys keys={keys} /></th><td>{does}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section id="sources">
              <h2>Data sources</h2>
              <p>
                Radar, satellite and model data are read straight from NOAA&apos;s public data buckets. EdgeWARN keeps
                official products distinct from its own analysis.
              </p>
              <div className={styles.tableWrap}>
                <table>
                  <thead><tr><th scope="col">Data</th><th scope="col">Source</th></tr></thead>
                  <tbody>
                    {DATA_SOURCES.map(([data, source]) => (
                      <tr key={data}><th scope="row">{data}</th><td>{source}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className={styles.disclaimer}>
                EdgeWARN is an independent service and is not affiliated with NOAA or the NWS. Automated analysis can be
                wrong or late. For decisions about safety, use official NWS products and instructions from local
                authorities.
              </p>
            </section>
          </article>
        </DocsBody>

        <nav className="ew-home-project-links" aria-label="Project information">
          <Link href="/">Home</Link>
          <Link href="/privacy">Privacy Policy</Link>
          <Link href="/terms">Terms</Link>
          <a href="https://github.com/ewsofficial" target="_blank" rel="noopener noreferrer">GitHub</a>
        </nav>
        <footer className="ew-home-footer">© {new Date().getFullYear()} {SITE_PUBLISHER}</footer>
      </div>
    </main>
  );
}
