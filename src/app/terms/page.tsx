import Link from "next/link";
import { pageMetadata, SITE_CONTACT_EMAIL, SITE_NAME, SITE_PUBLISHER } from "@/config/site";
import styles from "../privacy/privacy.module.css";

export const metadata = pageMetadata("/terms");

export default function TermsPage() {
  return (
    <main className={styles.page}>
      <div className={styles.container}>
        <nav className={styles.navigation} aria-label="Page navigation">
          <Link href="/">← Back to EdgeWARN</Link>
        </nav>
        <article className={styles.policy}>
          <h1>{"EdgeWARN Terms of Service"}</h1>

          <p><strong>{"Effective Date: September 17, 2026"}</strong><br /><strong>{"Last Updated: September 17, 2026"}</strong></p>

          <p>{"These Terms of Service (\"Terms\") constitute a legally binding agreement governing your access to and use of EdgeWARN, including its websites, dashboards, maps, visualizations, APIs, software, forecasts, data products, derived products, automated products, experimental products, documentation, and related services (collectively, the \"Service\")."}</p>

          <p>{"For purposes of these Terms, \"EdgeWARN,\" \"we,\" \"us,\" and \"our\" refer to the person or legal entity identified in Section 29 that operates the Service."}</p>

          <h2>{"1. Acceptance of These Terms"}</h2>

          <p>{"You may use the Service only subject to these Terms."}</p>

          <p>{"Where EdgeWARN presents a checkbox, button, account-registration process, API-registration process, acknowledgement screen, or similar mechanism stating that an action constitutes agreement to these Terms, completing that action constitutes your affirmative agreement to these Terms."}</p>

          <p>{"If you do not agree to these Terms, you must not use the Service."}</p>

          <p>{"Any Privacy Policy, API rules, acceptable-use requirements, or other policies expressly incorporated into these Terms form part of these Terms."}</p>

          <h2>{"2. Eligibility"}</h2>

          <p>{"You may enter into these Terms only if you have legal capacity to do so."}</p>

          <p>{"If applicable law requires a parent, guardian, or other authorized person to consent to your use of the Service, you may use portions of the Service requiring contractual acceptance only after legally sufficient consent has been provided."}</p>

          <p>{"Nothing in these Terms eliminates rights or protections that applicable law does not permit to be waived."}</p>

          <h2>{"3. Free Service"}</h2>

          <p>{"EdgeWARN is provided without charge."}</p>

          <p>{"No purchase or subscription is required to access the generally available Service."}</p>

          <p>{"The free availability of the Service does not create any obligation to continue providing the Service, any particular feature, any particular dataset, any API, any level of performance, or any minimum period of availability."}</p>

          <p>{"EdgeWARN may restrict, modify, suspend, or discontinue any part of the Service as provided in these Terms."}</p>

          <p>{"EdgeWARN will not impose a charge for a service without separately providing notice and obtaining whatever agreement to payment terms is required by applicable law."}</p>

          <h2>{"4. Nature of EdgeWARN"}</h2>

          <p>{"EdgeWARN is an independent weather-data visualization, analysis, research, and forecasting platform."}</p>

          <p>{"EdgeWARN may obtain, display, process, combine, transform, interpolate, extrapolate, analyze, or derive information from sources including:"}</p>

          <ul>
            <li>{"government agencies;"}</li>
            <li>{"weather radar;"}</li>
            <li>{"satellite systems;"}</li>
            <li>{"numerical weather-prediction models;"}</li>
            <li>{"observational networks;"}</li>
            <li>{"research organizations;"}</li>
            <li>{"third-party data providers; and"}</li>
            <li>{"automated data systems."}</li>
          </ul>

          <p>{"EdgeWARN may also create derived products using algorithms, machine learning, statistical methods, automated detection, numerical processing, interpolation, extrapolation, or other computational methods."}</p>

          <p>{"EdgeWARN is not the National Weather Service (\"NWS\"), National Oceanic and Atmospheric Administration (\"NOAA\"), Federal Emergency Management Agency (\"FEMA\"), or any other government, public-safety, emergency-management, fire, medical, law-enforcement, or emergency-warning organization."}</p>

          <p>{"Unless expressly identified as an official product originating from the appropriate governmental source, information displayed through EdgeWARN is not an official government forecast, watch, warning, advisory, evacuation order, emergency instruction, or public-safety communication."}</p>

          <h2>{"5. Critical Weather and Safety Disclaimer"}</h2>

          <p><strong>{"EDGEWARN IS NOT AN EMERGENCY WARNING SERVICE."}</strong></p>

          <p><strong>{"EDGEWARN MUST NOT BE USED AS YOUR SOLE OR PRIMARY SOURCE OF INFORMATION FOR ANY DECISION INVOLVING LIFE, HEALTH, PERSONAL SAFETY, PROPERTY, EMERGENCY RESPONSE, EVACUATION, SHELTERING, AVIATION, MARINE OPERATIONS, TRANSPORTATION, FIRE RESPONSE, PUBLIC WARNING, OR ANY OTHER SAFETY-CRITICAL ACTIVITY."}</strong></p>

          <p>{"For official watches, warnings, forecasts, evacuation information, and emergency instructions, consult appropriate official sources, including where applicable the National Weather Service, NOAA Weather Radio, governmental emergency-management authorities, and local authorities."}</p>

          <p>{"Weather information is inherently uncertain and time-sensitive."}</p>

          <p>{"Information available through EdgeWARN may at any time be inaccurate, incomplete, delayed, stale, corrupted, incorrectly processed, incorrectly synchronized, incorrectly displayed, unavailable, or obsolete."}</p>

          <p>{"EdgeWARN may, among other things:"}</p>

          <ul>
            <li>{"receive inaccurate, delayed, incomplete, or corrupted source data;"}</li>
            <li>{"fail to receive source data;"}</li>
            <li>{"experience upstream-data outages;"}</li>
            <li>{"contain software defects;"}</li>
            <li>{"experience processing errors;"}</li>
            <li>{"incorrectly analyze meteorological information;"}</li>
            <li>{"incorrectly locate, identify, classify, track, or characterize weather;"}</li>
            <li>{"fail to identify hazardous or severe weather;"}</li>
            <li>{"identify hazardous weather that does not occur;"}</li>
            <li>{"display stale or incorrectly timestamped information;"}</li>
            <li>{"experience hardware, networking, database, hosting, communication, or infrastructure failures;"}</li>
            <li>{"experience temporal or geographic synchronization errors;"}</li>
            <li>{"produce inaccurate forecasts;"}</li>
            <li>{"produce inaccurate automated detections;"}</li>
            <li>{"produce inaccurate machine-learning outputs;"}</li>
            <li>{"produce inaccurate probability or uncertainty estimates;"}</li>
            <li>{"incorrectly interpolate, extrapolate, aggregate, transform, compress, decode, or visualize data;"}</li>
            <li>{"omit relevant information;"}</li>
            <li>{"experience delays at any point between observation, collection, ingestion, processing, transmission, and display; or"}</li>
            <li>{"become partially or completely unavailable."}</li>
          </ul>

          <p><strong>{"THE ABSENCE OF A WARNING, DETECTION, FORECAST, ALERT, COLOR, SYMBOL, STORM OBJECT, OR OTHER INDICATION ON EDGEWARN DOES NOT MEAN THAT CONDITIONS ARE SAFE."}</strong></p>

          <p>{"You are responsible for verifying safety-critical information through appropriate official sources."}</p>

          <h2>{"6. Experimental and Automated Products"}</h2>

          <p>{"Some EdgeWARN products may be experimental, developmental, research-oriented, automated, statistical, algorithmic, or generated using machine-learning systems."}</p>

          <p>{"These products may not have undergone the validation, redundancy, quality-control procedures, operational testing, certification, or human review applicable to official meteorological products."}</p>

          <p>{"Experimental products may be modified, recalibrated, replaced, suspended, or discontinued at any time."}</p>

          <p>{"Forecast probabilities, tracks, projected areas, detections, classifications, uncertainty estimates, extrapolations, predicted intensities, and similar outputs are estimates rather than guarantees."}</p>

          <p>{"A probability produced by EdgeWARN does not establish that an event will or will not occur."}</p>

          <p>{"The absence of an EdgeWARN detection or forecast does not establish that a hazardous condition does not exist or will not develop."}</p>

          <h2>{"7. User Responsibility and Assumption of Risk"}</h2>

          <p>{"You are solely responsible for deciding whether and how to use information obtained through EdgeWARN."}</p>

          <p>{"You acknowledge that weather observations may contain errors, forecasts are inherently uncertain, automated systems may produce false positives and false negatives, upstream systems may fail, communications may be interrupted, and displayed information may differ from present conditions."}</p>

          <p>{"You are responsible for evaluating:"}</p>

          <ul>
            <li>{"timestamps;"}</li>
            <li>{"data age;"}</li>
            <li>{"validity periods;"}</li>
            <li>{"source information;"}</li>
            <li>{"geographic applicability;"}</li>
            <li>{"product metadata;"}</li>
            <li>{"uncertainty information; and"}</li>
            <li>{"other circumstances relevant to your intended use."}</li>
          </ul>

          <p>{"EdgeWARN is intended to supplement rather than replace appropriate official information sources."}</p>

          <p>{"To the fullest extent permitted by applicable law, you voluntarily assume all risks associated with your access to, use of, inability to use, or reliance upon the Service."}</p>

          <h2>{"8. No Duty to Monitor, Warn, Rescue, or Act"}</h2>

          <p>{"Use of EdgeWARN does not create a meteorologist-client relationship, emergency-services relationship, fiduciary relationship, professional-adviser relationship, agency relationship, partnership, joint venture, or other special relationship between you and EdgeWARN."}</p>

          <p>{"EdgeWARN does not undertake responsibility for continuously monitoring conditions applicable to you."}</p>

          <p>{"EdgeWARN does not undertake a duty to:"}</p>

          <ul>
            <li>{"identify any particular weather event;"}</li>
            <li>{"continuously monitor any location;"}</li>
            <li>{"detect hazardous conditions;"}</li>
            <li>{"warn any person;"}</li>
            <li>{"deliver an alert or notification;"}</li>
            <li>{"deliver information within any specified period;"}</li>
            <li>{"maintain any particular source of information;"}</li>
            <li>{"preserve historical data;"}</li>
            <li>{"determine whether you received information;"}</li>
            <li>{"determine whether you understood information;"}</li>
            <li>{"contact emergency services;"}</li>
            <li>{"initiate emergency action;"}</li>
            <li>{"rescue any person or property; or"}</li>
            <li>{"take action on your behalf."}</li>
          </ul>

          <p>{"Nothing about providing the Service should be construed as voluntarily assuming a duty that EdgeWARN would not otherwise have under applicable law."}</p>

          <h2>{"9. No Warranties"}</h2>

          <p><strong>{"TO THE FULLEST EXTENT PERMITTED BY APPLICABLE LAW, THE SERVICE AND ALL INFORMATION, DATA, SOFTWARE, FORECASTS, MODELS, DETECTIONS, PRODUCTS, VISUALIZATIONS, APIS, AND OTHER MATERIAL PROVIDED THROUGH EDGEWARN ARE PROVIDED \"AS IS,\" \"AS AVAILABLE,\" AND \"WITH ALL FAULTS.\""}</strong></p>

          <p><strong>{"EDGEWARN DISCLAIMS, TO THE FULLEST EXTENT PERMITTED BY LAW, ALL EXPRESS, IMPLIED, AND STATUTORY WARRANTIES."}</strong></p>

          <p>{"This includes warranties or representations concerning:"}</p>

          <ul>
            <li>{"accuracy;"}</li>
            <li>{"completeness;"}</li>
            <li>{"reliability;"}</li>
            <li>{"timeliness;"}</li>
            <li>{"availability;"}</li>
            <li>{"merchantability;"}</li>
            <li>{"fitness for a particular purpose;"}</li>
            <li>{"title;"}</li>
            <li>{"non-infringement;"}</li>
            <li>{"security;"}</li>
            <li>{"compatibility;"}</li>
            <li>{"uninterrupted operation;"}</li>
            <li>{"error-free operation;"}</li>
            <li>{"source-data accuracy;"}</li>
            <li>{"forecast skill;"}</li>
            <li>{"detection performance; and"}</li>
            <li>{"suitability for emergency, operational, scientific, commercial, aviation, marine, transportation, public-safety, or safety-critical use."}</li>
          </ul>

          <p>{"EdgeWARN does not warrant that defects will be corrected, that data will arrive within any particular period, that the Service will remain available, or that any particular feature, dataset, endpoint, product, or interface will continue to exist."}</p>

          <p>{"Any warranties that cannot legally be disclaimed remain applicable only to the minimum extent required by law."}</p>

          <h2>{"10. Exclusion of Liability"}</h2>

          <p><strong>{"TO THE FULLEST EXTENT PERMITTED BY APPLICABLE LAW, EDGEWARN AND ITS OWNERS, DEVELOPERS, OPERATORS, OFFICERS, EMPLOYEES, CONTRACTORS, CONTRIBUTORS, MAINTAINERS, AGENTS, AFFILIATES, LICENSORS, DATA PROVIDERS, AND SERVICE PROVIDERS SHALL HAVE NO LIABILITY WHATSOEVER ARISING OUT OF OR RELATING TO THE SERVICE, THESE TERMS, OR YOUR ACCESS TO, USE OF, INABILITY TO USE, OR RELIANCE UPON THE SERVICE."}</strong></p>

          <p><strong>{"THIS EXCLUSION APPLIES TO ALL CLAIMS, LOSSES, DAMAGES, INJURIES, COSTS, EXPENSES, AND LIABILITIES OF EVERY KIND, WHETHER DIRECT, INDIRECT, INCIDENTAL, CONSEQUENTIAL, SPECIAL, EXEMPLARY, PUNITIVE, ECONOMIC, NON-ECONOMIC, PROPERTY-RELATED, PERSONAL, COMMERCIAL, OR OTHERWISE."}</strong></p>

          <p><strong>{"TO THE FULLEST EXTENT PERMITTED BY APPLICABLE LAW, THIS EXCLUSION EXPRESSLY APPLIES EVEN WHEN A CLAIM, LOSS, DAMAGE, OR INJURY IS ALLEGED TO HAVE RESULTED IN WHOLE OR IN PART FROM EDGEWARN'S ORDINARY NEGLIGENCE."}</strong></p>

          <p>{"Without limiting the preceding provisions, EdgeWARN shall have no liability, to the fullest extent permitted by law, for claims arising from or relating to:"}</p>

          <ul>
            <li>{"inaccurate weather information;"}</li>
            <li>{"incorrect forecasts;"}</li>
            <li>{"incorrect storm tracks;"}</li>
            <li>{"incorrect probabilities;"}</li>
            <li>{"incorrect warnings or alerts;"}</li>
            <li>{"missed warnings or alerts;"}</li>
            <li>{"delayed warnings or alerts;"}</li>
            <li>{"unavailable warnings or alerts;"}</li>
            <li>{"false-positive detections;"}</li>
            <li>{"false-negative detections;"}</li>
            <li>{"machine-learning errors;"}</li>
            <li>{"automated-system errors;"}</li>
            <li>{"stale information;"}</li>
            <li>{"incorrectly timestamped information;"}</li>
            <li>{"source-data errors;"}</li>
            <li>{"source-data outages;"}</li>
            <li>{"data latency;"}</li>
            <li>{"ingestion failures;"}</li>
            <li>{"processing failures;"}</li>
            <li>{"API failures;"}</li>
            <li>{"software defects;"}</li>
            <li>{"database failures;"}</li>
            <li>{"hosting failures;"}</li>
            <li>{"network failures;"}</li>
            <li>{"cybersecurity incidents;"}</li>
            <li>{"interruption or discontinuation of the Service;"}</li>
            <li>{"inaccurate visualizations;"}</li>
            <li>{"interpolation or extrapolation errors;"}</li>
            <li>{"failure to identify dangerous conditions;"}</li>
            <li>{"property damage;"}</li>
            <li>{"bodily injury;"}</li>
            <li>{"death;"}</li>
            <li>{"economic loss;"}</li>
            <li>{"lost profits;"}</li>
            <li>{"lost revenue;"}</li>
            <li>{"lost business opportunities;"}</li>
            <li>{"business interruption;"}</li>
            <li>{"loss or corruption of data;"}</li>
            <li>{"decisions made using EdgeWARN;"}</li>
            <li>{"decisions made because information did not appear on EdgeWARN;"}</li>
            <li>{"reliance on EdgeWARN instead of an official information source;"}</li>
            <li>{"inability to access an official source through EdgeWARN;"}</li>
            <li>{"misuse of the Service; or"}</li>
            <li>{"reliance upon an experimental, automated, derived, probabilistic, or machine-learning product."}</li>
          </ul>

          <p>{"These exclusions apply regardless of the theory of liability asserted, including contract, tort, negligence, strict liability, statute, or otherwise, to the extent applicable law permits such liability to be excluded."}</p>

          <p>{"These exclusions apply even if EdgeWARN knew or was advised that a loss or injury was possible."}</p>

          <h2>{"11. Liability Fallback Where Complete Exclusion Is Not Permitted"}</h2>

          <p>{"If and only if applicable law does not permit EdgeWARN to completely exclude liability for a particular claim, but permits that liability to be contractually limited, then EdgeWARN's total aggregate liability for that claim and all related claims shall not exceed "}<strong>{"USD $100"}</strong>{", except to the extent applicable law requires a different minimum amount or prohibits that limitation."}</p>

          <p>{"The existence of this fallback limitation does not create liability where EdgeWARN would not otherwise be liable."}</p>

          <p>{"It does not create a cause of action, duty, remedy, warranty, or right that would not otherwise exist."}</p>

          <p>{"If applicable law prohibits both complete exclusion and the limitation described above, EdgeWARN's liability shall exist "}<strong>{"only to the minimum extent that applicable law requires it to exist."}</strong></p>

          <p><strong>{"NOTHING IN THESE TERMS SHALL BE CONSTRUED TO EXCLUDE OR LIMIT LIABILITY TO THE EXTENT, AND ONLY TO THE EXTENT, THAT APPLICABLE LAW PROHIBITS SUCH EXCLUSION OR LIMITATION."}</strong></p>

          <p>{"This includes liability arising from conduct such as fraud, willful misconduct, gross negligence, or other conduct only where and to the extent applicable law prohibits contractual exclusion or limitation of that liability."}</p>

          <h2>{"12. No Expansion of Liability"}</h2>

          <p>{"Nothing in these Terms:"}</p>

          <ul>
            <li>{"creates a duty that EdgeWARN would not otherwise have;"}</li>
            <li>{"establishes negligence or fault;"}</li>
            <li>{"establishes causation;"}</li>
            <li>{"constitutes an admission of liability;"}</li>
            <li>{"guarantees that any legal remedy is available;"}</li>
            <li>{"expands any statutory or common-law duty; or"}</li>
            <li>{"waives any defense, immunity, privilege, limitation, or protection otherwise available to EdgeWARN."}</li>
          </ul>

          <p>{"A provision preserving liability that cannot legally be waived shall not be interpreted as affirmatively assuming that liability."}</p>

          <h2>{"13. Acceptable Use"}</h2>

          <p>{"You may use EdgeWARN only for lawful purposes and in a manner that does not compromise the security, integrity, operation, availability, or accessibility of the Service."}</p>

          <p>{"You must not intentionally:"}</p>

          <ul>
            <li>{"overload EdgeWARN infrastructure;"}</li>
            <li>{"conduct denial-of-service or distributed-denial-of-service attacks;"}</li>
            <li>{"make abusive or disruptive requests;"}</li>
            <li>{"evade rate limits;"}</li>
            <li>{"evade authentication or access controls;"}</li>
            <li>{"evade restrictions or blocks;"}</li>
            <li>{"consume disproportionate system resources in a manner that interferes with the Service;"}</li>
            <li>{"obtain unauthorized access to accounts, systems, databases, servers, administrative interfaces, or infrastructure;"}</li>
            <li>{"scan, probe, exploit, or test EdgeWARN systems without authorization;"}</li>
            <li>{"exploit discovered vulnerabilities;"}</li>
            <li>{"introduce malware or malicious code;"}</li>
            <li>{"perform injection, remote-code-execution, credential, or similar attacks;"}</li>
            <li>{"interfere with another user's access;"}</li>
            <li>{"use stolen credentials;"}</li>
            <li>{"impersonate EdgeWARN or another organization;"}</li>
            <li>{"represent EdgeWARN-generated information as an official government product when it is not;"}</li>
            <li>{"falsify required attribution;"}</li>
            <li>{"violate applicable law using the Service;"}</li>
            <li>{"circumvent a suspension or restriction; or"}</li>
            <li>{"assist another person in prohibited conduct."}</li>
          </ul>

          <p>{"Automated access must comply with any published technical requirements, API documentation, quotas, rate limits, authentication requirements, and other restrictions."}</p>

          <h2>{"14. Suspension, Blocking, and Termination"}</h2>

          <p>{"To the fullest extent permitted by law, EdgeWARN may restrict, throttle, suspend, block, or terminate access to any portion of the Service."}</p>

          <p>{"EdgeWARN may do so where it reasonably determines that action is appropriate for security, abuse prevention, operational management, infrastructure protection, capacity management, legal compliance, Terms enforcement, or protection of other users."}</p>

          <p>{"EdgeWARN may restrict accounts, API credentials, sessions, requests, IP addresses, IP ranges, networks, devices, user agents, or other reasonably relevant identifiers."}</p>

          <p>{"Where permitted by law, EdgeWARN may take such action without prior notice."}</p>

          <p>{"Attempts to circumvent a suspension, restriction, or block may constitute an independent violation of these Terms."}</p>

          <p>{"You have no guaranteed right to continued access to EdgeWARN."}</p>

          <h2>{"15. Indemnification for Misuse"}</h2>

          <p>{"To the fullest extent permitted by applicable law, you agree to defend, indemnify, and hold harmless EdgeWARN and its owners, operators, developers, employees, contractors, agents, and contributors from third-party claims, liabilities, damages, judgments, penalties, and reasonable expenses, including reasonable attorneys' fees, arising directly from:"}</p>

          <ul>
            <li>{"your unlawful use of the Service;"}</li>
            <li>{"your material violation of these Terms;"}</li>
            <li>{"your intentional misuse of the Service;"}</li>
            <li>{"your unauthorized access to EdgeWARN systems;"}</li>
            <li>{"your infringement or misappropriation of another person's legal rights through your use of the Service; or"}</li>
            <li>{"your attempts to circumvent technical security measures or access restrictions."}</li>
          </ul>

          <p>{"This Section does not require indemnification to the extent applicable law prohibits it."}</p>

          <h2>{"16. APIs and Automated Access"}</h2>

          <p>{"Access to any EdgeWARN API is discretionary unless a separate written agreement expressly provides otherwise."}</p>

          <p>{"EdgeWARN may at any time:"}</p>

          <ul>
            <li>{"establish or modify quotas;"}</li>
            <li>{"establish or modify rate limits;"}</li>
            <li>{"change endpoints;"}</li>
            <li>{"modify schemas;"}</li>
            <li>{"change response formats;"}</li>
            <li>{"add or remove fields;"}</li>
            <li>{"change authentication mechanisms;"}</li>
            <li>{"revoke credentials;"}</li>
            <li>{"restrict automated access;"}</li>
            <li>{"introduce versioning requirements;"}</li>
            <li>{"temporarily disable an API; or"}</li>
            <li>{"discontinue an API."}</li>
          </ul>

          <p>{"Unless EdgeWARN expressly enters into a separate written service-level agreement, "}<strong>{"no service-level agreement or uptime commitment applies."}</strong></p>

          <p>{"Software that depends upon EdgeWARN should be designed to tolerate outages, delays, malformed responses, missing data, changed formats, changed schemas, changed endpoints, and permanent discontinuation."}</p>

          <h2>{"17. Third-Party and Government Data"}</h2>

          <p>{"EdgeWARN may incorporate information originating from NOAA, the National Weather Service, government agencies, universities, research organizations, mapping providers, data providers, software projects, or other third parties."}</p>

          <p>{"Such information may be governed by separate licenses, attribution obligations, disclaimers, rights, or restrictions."}</p>

          <p>{"EdgeWARN does not control and does not guarantee the accuracy, completeness, timeliness, availability, or continued availability of third-party information."}</p>

          <p>{"Display of third-party information does not imply sponsorship, affiliation, endorsement, certification, or approval."}</p>

          <p>{"EdgeWARN is not affiliated with or endorsed by NOAA, NWS, FEMA, or another government agency unless expressly stated otherwise."}</p>

          <h2>{"18. Intellectual Property"}</h2>

          <p>{"Except for government data, third-party materials, open-source software, and other material expressly identified as belonging to others, EdgeWARN-created branding, interface designs, documentation, graphics, original text, software, and other original materials are owned by EdgeWARN or the identified rights holder."}</p>

          <p>{"Certain EdgeWARN software may be distributed under a separate open-source license."}</p>

          <p>{"Where an applicable open-source license grants rights inconsistent with these Terms, that license controls with respect to the software governed by it."}</p>

          <p>{"Government and third-party data remain subject to whatever public-domain status, licenses, attribution obligations, rights, and restrictions apply to those materials."}</p>

          <p>{"Nothing in these Terms restricts rights independently granted under an applicable open-source or third-party license."}</p>

          <h2>{"19. Service Modification and Availability"}</h2>

          <p>{"EdgeWARN may add, modify, replace, restrict, suspend, or discontinue any feature or portion of the Service."}</p>

          <p>{"EdgeWARN does not guarantee:"}</p>

          <ul>
            <li>{"continuous availability;"}</li>
            <li>{"minimum uptime;"}</li>
            <li>{"historical-data retention;"}</li>
            <li>{"backwards compatibility;"}</li>
            <li>{"continued availability of API endpoints;"}</li>
            <li>{"continued availability of products or features;"}</li>
            <li>{"continued access to any upstream dataset;"}</li>
            <li>{"preservation of data; or"}</li>
            <li>{"preservation of a particular user interface."}</li>
          </ul>

          <p>{"Maintenance, bugs, cyberattacks, infrastructure failures, natural disasters, Internet failures, source-data outages, power failures, provider failures, or other circumstances may interrupt the Service."}</p>

          <h2>{"20. Security Research"}</h2>

          <p>{"Nothing in these Terms authorizes access to EdgeWARN systems beyond publicly authorized interfaces."}</p>

          <p>{"Suspected vulnerabilities should be privately disclosed to EdgeWARN."}</p>

          <p>{"Unless expressly authorized by a separately published security policy or written authorization, discovering a vulnerability does not authorize you to:"}</p>

          <ul>
            <li>{"exploit it;"}</li>
            <li>{"access another person's information;"}</li>
            <li>{"maintain unauthorized access;"}</li>
            <li>{"destroy or alter data;"}</li>
            <li>{"degrade the Service;"}</li>
            <li>{"extract information beyond what is reasonably necessary to identify the vulnerability; or"}</li>
            <li>{"publicly disclose exploit details before reasonable remediation."}</li>
          </ul>

          <h2>{"21. Privacy"}</h2>

          <p>{"EdgeWARN's collection, processing, retention, and use of personal information is governed by the EdgeWARN Privacy Policy where applicable."}</p>

          <p>{"These Terms do not eliminate rights provided by applicable privacy, consumer-protection, cybersecurity, or data-protection law."}</p>

          <h2>{"22. External Services"}</h2>

          <p>{"EdgeWARN may link to or interact with third-party websites, services, APIs, data providers, or software."}</p>

          <p>{"EdgeWARN does not control those services and, to the fullest extent permitted by law, is not responsible for their content, operation, security, accuracy, availability, or privacy practices."}</p>

          <p>{"Use of third-party services may be subject to separate terms."}</p>

          <h2>{"23. Changes to These Terms"}</h2>

          <p>{"EdgeWARN may modify these Terms from time to time."}</p>

          <p>{"Updated Terms will identify their effective date."}</p>

          <p>{"Where required by applicable law, EdgeWARN will provide notice or obtain renewed agreement before material revised Terms become binding."}</p>

          <p>{"Continued use after legally effective revised Terms constitutes acceptance where applicable law permits acceptance in that manner."}</p>

          <p>{"If you do not agree to revised Terms, you must stop using the Service."}</p>

          <h2>{"24. Governing Law"}</h2>

          <p>{"To the fullest extent permitted by applicable law, these Terms and disputes arising from or relating to the Service shall be governed by the laws of the State of New York, without regard to conflict-of-law principles."}</p>

          <p>{"Mandatory legal rights that applicable law does not permit the parties to alter remain unaffected."}</p>

          <h2>{"25. Jurisdiction and Venue"}</h2>

          <p>{"To the fullest extent permitted by applicable law, any judicial action arising from or relating to these Terms or the Service shall be brought exclusively in the state or federal courts having jurisdiction in "}<strong>{"Westchester County, New York"}</strong>{", and you consent to personal jurisdiction and venue in those courts."}</p>

          <p>{"This Section does not prevent either party from seeking relief in another forum where applicable law gives that party a non-waivable right to do so."}</p>

          <h2>{"26. Severability and Reformation"}</h2>

          <p>{"If any provision of these Terms is held invalid, unlawful, or unenforceable, the provision shall, where legally permissible, be enforced or modified to the maximum extent necessary to make it valid and enforceable while preserving its intended effect as closely as possible."}</p>

          <p>{"The remaining provisions shall remain effective."}</p>

          <p>{"If a liability exclusion is unenforceable only as applied to a particular claim or category of conduct, that determination shall not invalidate the exclusion as applied to any other claim or conduct."}</p>

          <h2>{"27. No Waiver"}</h2>

          <p>{"EdgeWARN's failure to enforce any provision of these Terms does not waive its right to enforce that provision or any other provision later."}</p>

          <p>{"A waiver in one circumstance does not constitute a continuing waiver."}</p>

          <h2>{"28. Survival"}</h2>

          <p>{"Sections that by their nature are intended to survive termination or cessation of use shall survive, including provisions concerning disclaimers, assumption of risk, liability, indemnification, intellectual property, governing law, jurisdiction, severability, and accrued rights."}</p>

          <h2>{"29. Entire Agreement"}</h2>

          <p>{"These Terms, together with policies or additional terms expressly incorporated into them, constitute the agreement governing your use of EdgeWARN."}</p>

          <p>{"They supersede prior terms or understandings concerning the subject matter addressed here, except for separate written agreements that expressly state that they supersede these Terms."}</p>

          <p>{"No informal statement, documentation, support communication, social-media statement, or other communication modifies these Terms unless it expressly states that it does so and is issued by a person authorized to modify them."}</p>

          <h2>{"30. Operator and Contact Information"}</h2>

          <p>{"The Service is operated by:"}</p>

          <p><strong>{SITE_PUBLISHER}</strong><br />{"operating as "}<strong>{SITE_NAME}</strong></p>

          {SITE_CONTACT_EMAIL ? <p><strong>{"Email:"}</strong>{` ${SITE_CONTACT_EMAIL}`}</p> : null}

          <hr />

          <h2>{"Important Safety Acknowledgement"}</h2>

          <p><strong>{"BY USING EDGEWARN, YOU ACKNOWLEDGE THAT WEATHER INFORMATION MAY BE DELAYED, INCOMPLETE, UNAVAILABLE, OR INCORRECT; THAT EDGEWARN IS NOT AN OFFICIAL EMERGENCY WARNING SERVICE; THAT EDGEWARN MUST NOT BE YOUR SOLE OR PRIMARY SOURCE FOR SAFETY-CRITICAL DECISIONS; THAT OFFICIAL SOURCES SHOULD BE USED FOR WARNINGS AND EMERGENCY INFORMATION; AND THAT YOUR USE OF EDGEWARN IS SUBJECT TO THESE TERMS."}</strong></p>
        </article>
      </div>
    </main>
  );
}
