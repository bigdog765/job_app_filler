# Repository architecture

This diagram describes the current source on `jaf-v2`. [AGENTS.md](../AGENTS.md)
defines the target architecture; differences and planned work appear below.

```mermaid
flowchart TB
  subgraph build["Local build"]
    Profile["profile.local.json · git-ignored"]
    Loader["build/profile-loader.cjs\nWebpack local-profile import"]
    Bundles["dist/ extension bundles"]
    Start["npm start · build/start.cjs"]
    Profile --> Loader --> Bundles
    Start --> Loader
  end

  subgraph page["Website context · supported ATS pages"]
    DOM["Application DOM\nWorkday / Greenhouse"]
    Inject["inject.ts\nInitial scan + MutationObserver"]
    Adapters["formFields/ adapters\nWorkday / Greenhouse / Greenhouse React"]
    Lifecycle["BaseFormInput + startAutofill\nPreserve existing values and edits"]
    DOM --> Inject --> Adapters --> Lifecycle
    Lifecycle -->|"Selected answer through site fill routine"| DOM
  end

  subgraph extension["Chrome extension contexts"]
    subgraph isolated["Isolated content script · each matching frame"]
      Content["contentScript.ts\nDOM-event request / response server"]
      Answers["answerService.ts\nProfile validation and answer lookup"]
      Resolver["profileResolver.ts + aiFallback.ts\nExact → bounded semantic → AI fallback"]
      Log["executionLog.ts\nBounded in-memory events"]
      Content --> Answers --> Resolver
      Answers --> Log
      Content --> Log
    end
    Popup["React popup\nProfile status · execution console · AI controls"]
    Worker["background.ts + profileMatcher.ts\nSender checks · AI setting · cache\nRequest deduplication · limits · timeouts"]
    Settings["chrome.storage.local\naiFallbackEnabled setting"]
    Popup <-->|"Tab messages · main frame only"| Content
    Popup <-->|"Runtime messages · AI status / toggle"| Worker
    Worker <--> Settings
    Resolver <-->|"Runtime messages · AI_MATCH\nField metadata + eligible IDs / labels / sections\nNo profile answer values"| Worker
  end

  subgraph service["Local Node.js service"]
    Bridge["server/index.cjs\n127.0.0.1:43127 · authenticated HTTP\nHost / origin checks · request validation"]
    Matcher["server/matcher.cjs\nPrompt + structured response validation"]
    Key["OPENAI_API_KEY\nEnvironment or git-ignored .env"]
    Bridge --> Matcher
    Key --> Matcher
  end
  OpenAI["OpenAI Responses API"]

  Bundles -->|"Load unpacked extension"| Content
  Bundles --> Popup
  Bundles --> Worker
  Content -->|"Inject web-accessible inject.js\nPass current bridge channel"| Inject
  Lifecycle <-->|"DOM CustomEvents\nField metadata / selected answer only"| Content
  Loader -->|"Profile included in content-script bundle"| Answers
  Worker <-->|"Bearer-authenticated /health and /match"| Bridge
  Start -->|"Start service before watch build"| Bridge
  Matcher <-->|"Question metadata / structured result"| OpenAI
```

## Answer resolution

1. The page adapter discovers a field and collects its label, section, type,
   and available choices. Autofill runs independently of the retired React widgets.
2. The content script validates the bundled profile and resolves exact aliases,
   then bounded local semantic matches. Eligibility checks enforce value types
   and employment/education record scopes. Ambiguity leaves the field unchanged.
3. Only a local `no-match` reaches AI fallback. The background worker sends
   eligible entry IDs and question metadata through the local service. Saved
   answer values remain in the content script; the API key stays in the service.
4. An eligible returned entry ID resolves to its original local value. The site
   adapter receives the selected answer. Existing values, user edits during
   lookup, removed fields, and changed field context prevent filling.
5. Failures and unsupported fields leave fields unchanged. Diagnostics go to the
   content script's event buffer; the popup reads the current tab's main frame.

## Current implementation versus target

- **AI guesses:** the current `aiFallback.ts`, background matcher, and service
  also handle generated text or option guesses, flagged in popup diagnostics.
  This differs from `AGENTS.md`, which requires selecting an existing entry or
  returning no match and forbids generating replacement answers. The diagram
  documents the source; it does not imply that migration requirement is met.
- **Supported sites:** the manifest injects on HTTPS Workday domains
  (`*.myworkdayjobs.com`, `*.myworkdaysite.com`) and `*.greenhouse.io`. The
  injected script chooses specific ATS adapters. Generic/custom career domains
  such as `jobs.masco.com` remain future work.
- **Profile refresh:** loading is at build time. Edit the profile, rebuild,
  reload the extension, and refresh the page. Personal bundles contain profile
  values and must not be published as release artifacts.
- **Legacy code:** editor components and datastore files remain in the tree,
  but widgets are not mounted, answer write bridge methods reject requests,
  and lookup does not use Chrome-saved answers. Existing user storage is retained.
- **Popup scope:** profile diagnostics, execution logs, and AI controls are
  implemented. The broader proposed-fill review and enable/disable interface
  described by the target architecture is not fully implemented.

See [profile setup and diagnostics](local-profile.md) for operation details.
