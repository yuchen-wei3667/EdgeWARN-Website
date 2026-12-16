'use client';

import { useEffect, useRef, type CSSProperties } from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowUpRight, Search, TriangleAlert } from 'lucide-react';
import { trackEvent } from '@/utils/analytics';
import { LandingFooter, LandingNav, openDashboard } from './LandingChrome';
import { mountLanding } from './scene';
import './landing.css';

/**
 * The landing page, copied from the approved artifact "EdgeWARN Landing Mockup"
 * (https://claude.ai/artifact/HYKssZWPt7Y3X1s5JL8zS4). The markup is the artifact's; its placeholder links
 * now point at the real routes. Everything that moves or draws lives in scene/ (one module per section), which owns the DOM
 * inside the containers below (React renders them once and never again).
 */

const DOCKER_RUN = `
docker run -d --name edgewarn --restart unless-stopped \\
  -p 5000:5000 \\
  -v edgewarn-runtime:/var/lib/edgewarn \\
  -v edgewarn-logs:/var/log/edgewarn \\
  ewsofficial/edgewarn:latest`;

export default function LandingPage({ fontClassName, modelCount }: { fontClassName: string; modelCount: number }) {
    const rootRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const root = rootRef.current;
        return root ? mountLanding(root) : undefined;
    }, []);

    return (
        <div ref={rootRef} className={`ew-landing ${fontClassName}`}>
            <LandingNav home="#top" modelCount={modelCount} />

            <div className="seq" id="top"><div className="stage">
                <div className="map" aria-hidden="true"><div className="zoom"><video id="radar" muted playsInline disablePictureInPicture disableRemotePlayback preload="none" poster="/landing/mayfield-poster.webp"></video><canvas id="overlay"></canvas></div></div>
                <header className="hero">
                    <div className="copy"><h1>Know what the sky is doing. Free for everyone.</h1>
                        <p className="line1">Live radar, official warnings and the hourly outlook for your town. Go as deep as {modelCount} forecast models when you want to.</p>
                        <div className="acts"><Link className="btn on-dark" href="/dashboard" onClick={openDashboard('hero')}>Check your town</Link><a className="btn line" href="#depth">See how it works</a></div></div>
                </header>
                <div className="veil" aria-hidden="true"></div>
            </div></div>

            <main>
                {/* 1 DEPTH */}
                <section className="band" id="depth">
                    <div className="in">
                        <div className="dhead">
                            <h2>One storm. As simple or as deep as you need.</h2>
                            <p className="lede">Most people only need to know what to do. Weather enthusiasts want every layer. Slide through one real storm to see both.</p>
                        </div>
                        <div className="depth">
                            <div>
                                {/* .dstick: the part that stays under the nav on phones while the level texts scroll (scroll.ts stackSteps) */}
                                <div className="dstick">
                                <div className="scene" id="scene" data-l="0">
                                    <canvas id="sc" role="img" aria-label="Real radar, warning and storm data for the Rolling Fork to Silver City, Mississippi tornado on the evening of March 24, 2023, shown at four levels of detail"></canvas>
                                    <div className="vw" id="vw">
                                        <div className="vw-tabs" aria-hidden="true"><span>Profile</span><span className="on">3D</span></div>
                                        <div className="vw-body">
                                            <div className="vw-stage" id="vs"><canvas id="vc" role="img" aria-label="3D view of the storm's radar echoes from the MRMS 3D reflectivity scan, 33 heights up to 19 km. Drag to orbit, scroll to zoom, double-click to reset."></canvas><canvas id="vov" className="vw-ov" aria-hidden="true"></canvas><span className="vw-chip" id="vchip"></span><span className="vw-hint">Drag to orbit, scroll to zoom</span></div>
                                            <div className="vw-foot">
                                                <div className="vw-cb" role="img" aria-label="Reflectivity color scale, 20 to 70 dBZ"><i id="vcb"></i><span><b>20</b><b>30</b><b>40</b><b>50</b><b>60</b><b>70 dBZ</b></span></div>
                                                <label htmlFor="vr1">Hide below<output id="vo1">30 dBZ</output><input id="vr1" type="range" min="20" max="55" step="5" defaultValue="30" /></label>
                                                <label htmlFor="vr2">Height stretch<output id="vo2">1.25×</output><input id="vr2" type="range" min="0.5" max="3" step="0.25" defaultValue="1.25" /></label>
                                            </div>
                                        </div>
                                    </div>
                                    <div className="clock" id="sclock" aria-hidden="true"></div>
                                    <div className="plain" id="plain"></div>
                                    <p className="sfail" id="sfail" hidden>The storm data did not load. Reload the page to try again.</p>
                                </div>
                                <div className="dial">
                                    <input id="dial" type="range" min="0" max="3" step="any" defaultValue="0" aria-label="Level of detail" aria-describedby="dcopy" />
                                    <div className="stops" id="stops" style={{ '--i': 0 } as CSSProperties}><span className="stops-thumb" aria-hidden="true"></span><button aria-pressed="true">Just tell me</button><button aria-pressed="false">Show me why</button><button aria-pressed="false">Follow the storm</button><button aria-pressed="false">Go deeper</button></div>
                                </div>
                                </div>
                                <p className="small">The Rolling Fork to Silver City, Mississippi tornado of March 24, 2023. This tornado caused fatalities; it&apos;s used here to show how warnings unfolded.</p>
                            </div>
                            <div className="dcopy" id="dcopy" aria-live="polite">
                                <h3 id="dh"></h3><p id="dp"></p>
                                <ol className="dsteps" id="dsteps"></ol>
                                <ul className="layers" id="layers"></ul>
                            </div>
                        </div>
                    </div>
                </section>

                {/* 2 MINUTES */}
                <section className="band alt" id="minutes">
                    <div className="in">
                        <h2>Severe weather gives you minutes. Spend them well.</h2>
                        <p className="lede">EdgeWARN shows how a storm develops around an official warning. Lead times vary. When the NWS issues a warning, act on it — don&apos;t wait for anything else.</p>
                        {/* .mins-stage: on phones the screen that stays put while the scroll plays the minutes (#minutes.track) */}
                        <div className="mins"><div className="mins-stage">
                            <div className="mapbox">
                                <video id="mv" muted playsInline disablePictureInPicture disableRemotePlayback preload="none" poster="/landing/barnsdall-poster.webp" aria-hidden="true"></video>
                                <canvas id="mc" role="img" aria-label="Real radar from the Barnsdall tornado with the National Weather Service warning and EdgeWARN's StormProb path, stepping from 8:50 PM to touchdown at 9:12 PM CDT"></canvas>
                            </div>
                            <div>
                                <ol className="tl" id="tl"></ol>
                                <div className="playrow"><button className="btn on-dark" id="play">Play the minutes</button><span className="t" id="clock"></span></div>
                                <div className="tl-now" id="tlnow"><b></b><p></p></div>
                            </div>
                        </div></div>
                        <p className="small">Real radar and NWS warnings from the Barnsdall–Bartlesville EF4, May 6, 2024. This tornado caused fatalities; it&apos;s used here to show how warnings unfolded. The StormProb path was made afterwards from archived data, for illustration only, not a live forecast. Sources: NOAA MRMS radar; NWS warnings via the Iowa Environmental Mesonet. NWS warnings remain the official word.</p>
                    </div>
                </section>

                {/* 3 TOOLKIT */}
                <section className="band" id="toolkit">
                    <div className="in">
                        <h2>Everything in one place. Nothing to piece together.</h2>
                        <p className="lede">Most people check the forecast in one app, radar in another and get warnings as a text. Here they share one map, one timeline and one link you can send to a friend.</p>
                        {/* .tk-screen: on phones the screen that stays put while the scroll walks the panels (#toolkit.track) */}
                        <div className="tk" id="tk"><div className="tk-screen">
                            <div className="tk-segbar"><div className="tk-seg" role="tablist" aria-label="Where the tools live" style={{ '--i': 0 } as CSSProperties}>
                                <span className="tk-thumb" aria-hidden="true"></span>
                                <button role="tab" id="tk-t0" aria-controls="tk-p0" aria-selected="true">Your town</button>
                                <button role="tab" id="tk-t1" aria-controls="tk-p1" aria-selected="false" tabIndex={-1}>Interactive map</button>
                                <button role="tab" id="tk-t2" aria-controls="tk-p2" aria-selected="false" tabIndex={-1}>Models</button>
                            </div></div>
                            <div className="tk-stage">
                                <div className="tk-panel on" id="tk-p0" role="tabpanel" aria-labelledby="tk-t0">
                                    {/* A small copy of the dashboard's Today page in its warning state (Dashboard/home), filled by scene/toolkit.ts.
                                        Its controls are pictures, so the whole window is one link into the dashboard. */}
                                    <Link className="tk-win db" id="tw" href="/dashboard" onClick={openDashboard('toolkit_preview')} aria-label="Open your town in the EdgeWARN dashboard">
                                        <div className="db-top" aria-hidden="true">
                                            <Image src="/assets/EdgeWARN-2026.png" alt="" width={28} height={28} />
                                            <span className="db-search"><Search />New York, NY</span>
                                            <span className="db-tabs"><span aria-current="page">Today</span><span>Hourly</span><span>10-Day</span><span>Map<ArrowUpRight /></span></span>
                                        </div>
                                        <div className="db-main">
                                            <div className="db-text">
                                                <div className="db-meta"><p className="db-pill"><TriangleAlert aria-hidden="true" /><span id="tw-event"></span></p><span id="tw-until"></span></div>
                                                <p className="db-head" id="tw-head"></p>
                                                <p className="db-body" id="tw-body"></p>
                                                <div className="db-actions" aria-hidden="true"><span className="db-btn">What to do now</span><span className="db-btn">Full NWS alert<ArrowUpRight /></span></div>
                                                <dl className="db-facts" id="tw-facts"></dl>
                                                <p className="db-also" id="tw-also"></p>
                                            </div>
                                            <div className="db-map">
                                                <canvas id="tk-town" role="img" aria-label="Radar over New York City with the official flash flood warning drawn in its NWS color"></canvas>
                                                <span className="db-cap" aria-hidden="true"><span id="tw-radar">Radar</span><span className="db-cap-link">Open map<ArrowUpRight /></span></span>
                                            </div>
                                        </div>                                    </Link>
                                    <div className="tk-side">
                                        <h3>Your town at a glance</h3>
                                        <p>Conditions, official alerts and the hourly outlook for one place, in plain language.</p>
                                        <ul className="tk-list">
                                            <li><div className="tk-row"><b>What your warning means for you</b><span>What each warning means and what to do about it.</span></div></li>
                                            <li><div className="tk-row"><b>Hourly outlook</b><span>The next hours, in words first and numbers second.</span></div></li>
                                        </ul>
                                        <Link className="btn on-dark" href="/dashboard" onClick={openDashboard('toolkit')}>Check your town</Link>
                                    </div>
                                </div>
                                <div className="tk-panel" id="tk-p1" role="tabpanel" aria-labelledby="tk-t1">
                                    <div className="tk-win">
                                        <div className="tk-bar"><b>Interactive map</b><time id="tk-time1"></time></div>
                                        <div className="tk-view"><canvas id="tk-map" role="img" aria-label="Radar, warnings, storm reports and lightning from the remnants of Hurricane Ida, on one map"></canvas></div>
                                        <div className="tk-scrub"><label htmlFor="tk-scrub">Rewind</label><input id="tk-scrub" type="range" min="0" max="15" step="0.01" defaultValue="11" /></div>
                                    </div>
                                    <div className="tk-side">
                                        <h3>Radar, warnings and storms on one map</h3>
                                        <p>Turn layers on and off, rewind through recent radar, and send the address to a friend: the map keeps your view in the link.</p>
                                        <ul className="tk-list">
                                            <li><button className="tk-row" data-layer="radar" aria-pressed="true"><b><span className="tk-name">Live radar, every tilt</span><span className="tk-chip">Live Radar</span></b><span>Start with national radar. Go deeper into NEXRAD by station: seven tilts, velocity, spectrum width and a 3D volume.</span><i className="tk-sw"></i></button></li>
                                            <li><button className="tk-row" data-layer="warn" aria-pressed="true"><b><span className="tk-name">Official warnings, explained</span><span className="tk-chip">Official Warnings</span></b><span>Every active NWS watch and warning, in the official colors.</span><i className="tk-sw"></i></button></li>
                                            <li><button className="tk-row" data-layer="lsr" aria-pressed="false"><b><span className="tk-name">Storm reports</span><span className="tk-chip">Storm Reports</span></b><span>Flash flooding, wind damage and tornado reports, placed where they happened.</span><i className="tk-sw"></i></button></li>
                                            <li><button className="tk-row" data-layer="fl" aria-pressed="false"><b><span className="tk-name">Satellite and lightning</span><span className="tk-chip">Satellite and Lightning</span></b><span>GOES lightning flashes laid over the radar.</span><i className="tk-sw"></i></button></li>
                                        </ul>
                                        <Link className="btn on-dark" href="/interactive-map">Open the map</Link>
                                    </div>
                                </div>
                                <div className="tk-panel" id="tk-p2" role="tabpanel" aria-labelledby="tk-t2">
                                    <div className="tk-win">
                                        <div className="tk-bar"><b>Models</b><time id="tk-time2"></time></div>
                                        <div className="tk-view"><canvas id="tk-mod" role="img" aria-label="A model's instability field beside a simplified sounding from the Upton, New York weather balloon, on one screen"></canvas></div>
                                    </div>
                                    <div className="tk-side">
                                        <h3>{modelCount} models, side by side</h3>
                                        <p>Compare any two runs on the same map, then drop to a sounding for the same place.</p>
                                        <ul className="tk-list">
                                            <li><button className="tk-row" data-pane="l" aria-pressed="false"><b>HRRR to ECMWF AIFS</b><span>Ensembles and AI models too, compared on one screen.</span></button></li>
                                            <li><button className="tk-row" data-pane="r" aria-pressed="false"><b>Soundings</b><span>The atmosphere from the ground up, observed or modeled, with the instability numbers worked out.</span></button></li>
                                            <li><div className="tk-row"><b>Point forecasts</b><span>A meteogram for any place, from the same model runs.</span></div></li>
                                            <li><div className="tk-row"><b>Make it yours</b><span>Load your own GRLevelX color tables and export any model as an image or MP4 at social sizes.</span></div></li>
                                        </ul>
                                        <Link className="btn on-dark" href="/models">Open models</Link>
                                    </div>
                                </div>
                            </div>
                        </div></div>
                    </div>
                </section>

                {/* TRUST */}
                <section className="band alt" id="trust">
                    <div className="in">
                        <h2>Official warnings look official. Our analysis never does.</h2>
                        <p className="lede">A guess should never look like a warning. The two are drawn differently on every screen.</p>
                        <div className="tmap">
                            <div>
                                <div className="tk-win">
                                    <div className="tk-bar"><b>One storm, two kinds of information</b></div>
                                    <div className="tk-view"><canvas id="tr-cv" role="img" aria-label="Real radar of a supercell near Rolling Fork, Mississippi, with the official National Weather Service tornado warning drawn as a solid red polygon and EdgeWARN's automated storm path drawn as a dashed cyan outline"></canvas></div>
                                </div>
                                <div className="tk-seg" id="tr-seg" role="radiogroup" aria-label="What to show on the map" style={{ '--i': 2, marginTop: '1rem' } as CSSProperties}><span className="tk-thumb" aria-hidden="true"></span><button role="radio" aria-checked="false">Official</button><button role="radio" aria-checked="false">Analysis</button><button role="radio" aria-checked="true">Both</button></div>
                            </div>
                            <div className="tspecs">
                                <div className="spec official" id="sp-off"><div className="spec-in"><i className="swatch" aria-hidden="true"></i><div><span className="stag">Official</span><b>Solid red. Issued by the NWS.</b><p>The polygon the forecasters drew, in the NWS colors. EdgeWARN shows it exactly as issued and never edits it.</p></div></div></div>
                                <div className="spec analysis" id="sp-an"><div className="spec-in"><i className="swatch" aria-hidden="true"></i><div><span className="stag">Analysis</span><b>Shaded, never solid. Made by EdgeWARN.</b><p>StormProb, EdgeWARN&apos;s own storm-path estimate, shades where a storm is likely to pass in the next hour. Automated analysis: always tagged, never dressed up as a warning.</p></div></div></div>
                            </div>
                        </div>
                        <p className="disclosure">Official warnings remain NWS products. EdgeWARN adds visualization and automated analysis. Always follow instructions from the NWS and local authorities.</p>
                    </div>
                </section>

                {/* 4 FREE */}
                <section className="band" id="free">
                    <div className="in">
                        <div className="free">
                            <div className="big" aria-label="Free">Free.</div>
                            <div>
                                <ul className="facts">
                                    <li><b>Free to use, for everyone.</b><span>Built on the same NOAA data forecasters use, open to anyone with a browser.</span></li>
                                    <li><b>Open source under the MIT license.</b><span>Read the code, or run your own copy for your school, county or club.</span></li>
                                    <li><b>Built on public data.</b><span>NOAA and the National Weather Service, read straight from their public storage.</span></li>
                                </ul>
                            </div>
                        </div>
                        <details className="selfhost">
                            <summary>Run your own copy</summary>
                            <div className="term"><span className="c"># Run your own: ingest, analysis, radar and API on port 5000</span>{DOCKER_RUN}</div>
                            <p className="small">The command comes from the EdgeWARN Core README.</p>
                        </details>
                    </div>
                </section>

                <section className="band close" id="open">
                    <div className="in">
                        <h2>See what&apos;s coming to your town.</h2>
                        <p className="lede">Live radar, official warnings and the hourly outlook, free in any browser.</p>
                        <div className="acts"><Link className="btn on-dark" href="/dashboard" onClick={openDashboard('door')}>Check your town</Link><Link className="btn line" href="/products" onClick={() => trackEvent('home_open_products', { source: 'closing' })}>Explore the advanced tools</Link></div>
                    </div>
                </section>
            </main>
            <LandingFooter />
        </div>
    );
}
