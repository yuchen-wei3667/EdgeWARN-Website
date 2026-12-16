import Link from "next/link";
import { pageMetadata } from "@/config/site";
import styles from "./privacy.module.css";

export const metadata = pageMetadata("/privacy");

export default function PrivacyPage() {
  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <nav className={styles.navigation} aria-label="Page navigation">
          <Link href="/">← Back to EdgeWARN</Link>
        </nav>
        <article className={styles.policy}>
        <h1>{"EdgeWARN Privacy Policy"}</h1>

        <p><strong>{"Effective Date:"}</strong>{" December 10, 2026"}</p>

        <p>{"EdgeWARN respects user privacy and is designed to collect as little personal information as reasonably necessary to operate and understand use of the service."}</p>

        <p>{"This Privacy Policy explains what information may be collected when you access or use EdgeWARN, how that information is used, and the choices available to you."}</p>

        <p>{"By using EdgeWARN, you acknowledge the practices described in this Privacy Policy."}</p>

        <h2>{"1. Information EdgeWARN Does Not Intentionally Collect"}</h2>

        <p>{"EdgeWARN does not require users to create an account or provide personal information in order to use the service."}</p>

        <p>{"EdgeWARN does not intentionally collect:"}</p>

        <ul>
          <li>{"Your name;"}</li>
          <li>{"Your email address;"}</li>
          <li>{"Your phone number;"}</li>
          <li>{"Your home or mailing address;"}</li>
          <li>{"Payment information;"}</li>
          <li>{"Account credentials;"}</li>
          <li>{"Government identification information;"}</li>
          <li>{"Precise GPS location;"}</li>
          <li>{"Device location obtained through browser geolocation permissions; or"}</li>
          <li>{"User-generated advertising profiles."}</li>
        </ul>

        <p>{"EdgeWARN does not sell personal information."}</p>

        <h2>{"2. Location Information"}</h2>

        <p>{"EdgeWARN does not request, collect, store, or share your precise device location through browser geolocation services."}</p>

        <p>{"In particular, EdgeWARN does not transmit your GPS coordinates or other precise device-location information to EdgeWARN for analytics purposes."}</p>

        <p>{"Like virtually all Internet services, EdgeWARN's hosting providers, network infrastructure, or other technical service providers may necessarily process an Internet Protocol (\"IP\") address when your device communicates with EdgeWARN. An IP address can sometimes be used to estimate a broad geographic area, such as a city or region. This is different from collecting your precise device location."}</p>

        <p>{"The self-hosted analytics described in Section 3 also receives your IP address through EdgeWARN's own first-party proxy (\"/telemetry/*\" to the Umami instance). Umami uses the IP transiently to derive an approximate country/region/city and to compute an anonymous session identifier, and does not store the raw IP address in the analytics database. See Section 3 for the full list of analytics fields."}</p>

        <p>{"EdgeWARN does not use such information to track your precise physical location."}</p>

        <h2>{"3. Usage Analytics"}</h2>

        <p>{"EdgeWARN uses "}<strong>{"Umami"}</strong>{", self-hosted on infrastructure controlled by EdgeWARN, for activity analytics. Analytics requests are sent only to EdgeWARN's own origin through a first-party proxy (\"/telemetry/*\"); the visitor's browser makes no direct request to a third-party analytics provider for this purpose."}</p>

        <p>{"Umami is used solely to help understand how EdgeWARN is being used and to improve the service. Analytics information may include information such as:"}</p>

        <ul>
          <li>{"Page paths viewed (the pathname, plus the campaign parameters listed next when a link contains them — all other URL query parameters and all fragments are excluded, so parameters such as \"?lat=\", \"?lon=\", \"?location=\", \"?focusCell=\", \"?date=\", and ad-click IDs are not stored);"}</li>
          <li>{"Campaign parameters (only the five standard UTM parameters: \"utm_source\", \"utm_medium\", \"utm_campaign\", \"utm_content\", and \"utm_term\". These are labels placed in a link by whoever shared it, and show which post or campaign led to a visit);"}</li>
          <li>{"Page titles (which do not include your location or search text);"}</li>
          <li>{"Hostname;"}</li>
          <li>{"Referrers (for a link from another website, only that site's origin, such as \"https://example.com\", without the page path, query string, or fragment; for a link within EdgeWARN, only the pathname);"}</li>
          <li>{"Browser type;"}</li>
          <li>{"Operating system or device type;"}</li>
          <li>{"Screen or viewport characteristics;"}</li>
          <li>{"Browser language preference;"}</li>
          <li>{"Approximate country, region, or city derived from the IP address (broad geographic area only, not precise location);"}</li>
          <li>{"Anonymous session and visit identifiers and aggregate durations (pseudonymous identifiers used only to count visits and measure aggregate activity — they are not linked to an account, name, email, or advertising profile);"}</li>
          <li>{"General usage events, such as interactions with features (coarse categories such as which layer or tab was used — never coordinates, search text, names, or free-text input); and"}</li>
          <li>{"Dates and times of visits or interactions."}</li>
        </ul>

        <p>{"Apart from the five UTM parameters listed above, EdgeWARN does not collect URL query strings or fragments through analytics. EdgeWARN also does not collect precise coordinates, or the search text or location names you enter in EdgeWARN, through analytics. EdgeWARN does not use session replay, heatmap recording, canvas recording, or console-log capture, and does not load Umami's recorder script."}</p>

        <p>{"EdgeWARN does not use Umami analytics to build advertising profiles or to serve targeted advertising."}</p>

        <p>{"Analytics information is used for purposes such as understanding traffic levels, determining which features are used, identifying technical problems, and improving EdgeWARN."}</p>

        <h2>{"4. Cookies and Similar Technologies"}</h2>

        <p>{"EdgeWARN does not use cookies for advertising or cross-site behavioral tracking."}</p>

        <p>{"EdgeWARN's Umami configuration does not place analytics cookies on your device and does not use persistent visitor identifiers. The Umami tracker honors the browser Do Not Track setting for analytics. The only analytics-related browser storage is the optional \"umami.disabled\" localStorage flag, which is set only if you (or someone using your browser) manually opts out of being counted; it is never used for tracking."}</p>

        <p>{"Other necessary technical components of the website or its infrastructure may use browser storage, caching, or similar technologies when required for normal website functionality. Such technologies are not used by EdgeWARN to create advertising profiles."}</p>

        <h2>{"5. Server and Security Logs"}</h2>

        <p>{"Web servers, hosting providers, content-delivery systems, security systems, or other infrastructure used to provide EdgeWARN may automatically process technical information when a request is made. This includes requests to EdgeWARN's own analytics proxy endpoints (\"/telemetry/*\"), which are logged like other site requests."}</p>

        <p>{"This may include:"}</p>

        <ul>
          <li>{"IP addresses;"}</li>
          <li>{"Request timestamps;"}</li>
          <li>{"Requested URLs;"}</li>
          <li>{"HTTP status codes;"}</li>
          <li>{"Browser or user-agent information; and"}</li>
          <li>{"Other information necessary to deliver, secure, troubleshoot, and maintain the service."}</li>
        </ul>

        <p>{"Such information may be retained temporarily where reasonably necessary for security, reliability, abuse prevention, debugging, or infrastructure operation."}</p>

        <p>{"EdgeWARN does not use server logs for targeted advertising."}</p>

        <h2>{"6. Weather and Map Data"}</h2>

        <p>{"When you interact with radar imagery, weather products, forecasts, maps, warnings, or other meteorological features, EdgeWARN may process requests necessary to retrieve and display those products."}</p>

        <p>{"Your use of a particular map area or weather product does not mean that EdgeWARN knows or collects your physical location."}</p>

        <p>{"For example, viewing radar data for Oklahoma does not establish that you are physically located in Oklahoma."}</p>

        <h2>{"7. How Information Is Used"}</h2>

        <p>{"Information processed through EdgeWARN may be used only for legitimate operational purposes, including:"}</p>

        <ul>
          <li>{"Providing EdgeWARN and its features;"}</li>
          <li>{"Measuring aggregate website activity;"}</li>
          <li>{"Understanding how features are used;"}</li>
          <li>{"Maintaining system performance and reliability;"}</li>
          <li>{"Diagnosing errors and technical problems;"}</li>
          <li>{"Protecting EdgeWARN against abuse, attacks, or unauthorized activity;"}</li>
          <li>{"Improving the user experience;"}</li>
          <li>{"Developing and testing new features; and"}</li>
          <li>{"Complying with applicable legal obligations."}</li>
        </ul>

        <p>{"EdgeWARN does not use collected information for targeted advertising."}</p>

        <h2>{"8. Sale or Sharing of Personal Information"}</h2>

        <p>{"EdgeWARN does "}<strong>{"not sell personal information"}</strong>{"."}</p>

        <p>{"EdgeWARN does not share personal information with advertisers for targeted or behavioral advertising."}</p>

        <p>{"Information may be disclosed to service providers only where reasonably necessary for them to provide infrastructure, hosting, analytics, security, or other technical services used by EdgeWARN. Analytics itself is self-hosted by EdgeWARN and is not sent to a third-party analytics company."}</p>

        <p>{"These providers may process information according to their own applicable contractual obligations and privacy practices."}</p>

        <h2>{"9. Legal Disclosures"}</h2>

        <p>{"EdgeWARN may disclose information where reasonably necessary to:"}</p>

        <ul>
          <li>{"Comply with applicable law, regulation, court order, subpoena, or other valid legal process;"}</li>
          <li>{"Respond to lawful requests from governmental authorities;"}</li>
          <li>{"Investigate fraud, abuse, attacks, or security incidents;"}</li>
          <li>{"Protect EdgeWARN's systems, users, operators, or other persons; or"}</li>
          <li>{"Establish, exercise, or defend legal rights."}</li>
        </ul>

        <p>{"Nothing in this Privacy Policy requires EdgeWARN to retain information that it would not otherwise retain."}</p>

        <h2>{"10. Data Retention"}</h2>

        <p>{"EdgeWARN seeks to retain information only for as long as reasonably necessary for the purpose for which it was collected."}</p>

        <p>{"Analytics event data is retained for up to 180 days for purposes such as historical usage analysis and service improvement, then deleted or aggregated. Database backups containing analytics data rotate on the same schedule and are not kept as a separate long-term archive. Analytics dashboard access is limited to named operators, public share URLs are disabled, and analytics exports are used only for service operation."}</p>

        <p>{"Technical and security logs (including proxy logs for \"/telemetry/*\") are retained for up to 30 days where reasonably necessary for security, reliability, abuse prevention, debugging, or infrastructure operation, unless a longer period is required by operational, security, troubleshooting, or legal requirements."}</p>

        <p>{"Information may be deleted, anonymized, aggregated, or overwritten when it is no longer reasonably needed."}</p>

        <h2>{"11. Data Security"}</h2>

        <p>{"EdgeWARN uses reasonable technical and organizational measures intended to protect the systems and information under its control."}</p>

        <p>{"However, no website, network, transmission method, or storage system can be guaranteed to be completely secure. EdgeWARN therefore cannot guarantee the absolute security of information transmitted through or processed by the service."}</p>

        <h2>{"12. Third-Party Services and Links"}</h2>

        <p>{"EdgeWARN may display information obtained from third-party data sources or contain links to third-party websites, services, datasets, or resources."}</p>

        <p>{"This Privacy Policy applies only to EdgeWARN."}</p>

        <p>{"Third-party services operate under their own privacy policies and practices. EdgeWARN is not responsible for the privacy practices, security, content, or operation of third-party services."}</p>

        <h2>{"13. Children's Privacy"}</h2>

        <p>{"EdgeWARN is a general-purpose weather information service and is not designed to collect personal information from children."}</p>

        <p>{"Because EdgeWARN does not require accounts and is designed to minimize the collection of personal information, users generally do not need to provide identifying information to access the service."}</p>

        <p>{"If EdgeWARN becomes aware that personal information from a child has been collected in a manner inconsistent with applicable law, reasonable steps may be taken to delete or otherwise appropriately handle that information."}</p>

        <h2>{"14. Your Privacy Choices"}</h2>

        <p>{"Because EdgeWARN does not require user accounts and intentionally minimizes collection of personal information, EdgeWARN generally holds only pseudonymous analytics information (such as anonymous session identifiers) that is not linked to your name, contact details, or account — there is no account to look up. Analytics session identifiers cannot reasonably be used to identify you by name on their own."}</p>

        <p>{"Users may also use browser privacy controls, tracking protections, content blockers, or similar technologies according to their own preferences."}</p>

        <p>{"Where applicable law grants you rights regarding personal information that EdgeWARN actually possesses about you, you may contact EdgeWARN to exercise those rights."}</p>

        <p>{"EdgeWARN may need sufficient information to identify the relevant data and verify a request before taking action."}</p>

        <h2>{"15. Do Not Track and Global Privacy Signals"}</h2>

        <p>{"Because EdgeWARN does not use personal information for targeted advertising or cross-site behavioral advertising, browser \"Do Not Track\" settings generally do not change how EdgeWARN operates, except that the Umami tracker is configured to honor Do Not Track for analytics collection."}</p>

        <p>{"Where applicable law requires recognition of legally binding browser-based privacy preference signals, EdgeWARN will comply with those requirements."}</p>

        <h2>{"16. Changes to This Privacy Policy"}</h2>

        <p>{"EdgeWARN may update this Privacy Policy periodically to reflect changes in the service, its technology, applicable law, or privacy practices."}</p>

        <p>{"The effective date at the top of this Privacy Policy will be updated when the policy changes."}</p>

        <p>{"Material changes may also be communicated through a notice within EdgeWARN or through another reasonable method."}</p>

        <p>{"Continued use of EdgeWARN after an updated Privacy Policy becomes effective means that the updated policy will govern subsequent use of the service to the extent permitted by applicable law."}</p>

        <h2>{"17. Contact"}</h2>

        <p>{"Questions, concerns, or privacy-related requests regarding EdgeWARN may be submitted through the contact method provided on the EdgeWARN website."}</p>

        <hr />

        <p><strong>{"Summary:"}</strong>{" EdgeWARN does not require an account, does not collect or share precise device location, does not sell personal information, and does not use personal information for targeted advertising. Umami is self-hosted by EdgeWARN and used solely for activity analytics and service improvement. Analytics records page pathnames, the five standard UTM campaign parameters, and the origin only of external referrers, without other query parameters, replay recording, cookies, or persistent visitor identifiers."}</p>
        </article>
      </div>
    </main>
  );
}

