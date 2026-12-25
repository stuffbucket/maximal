# Changelog

## [0.7.0-rc.2](https://github.com/stuffbucket/maximal/compare/v0.6.0-rc.2...v0.7.0-rc.2) (2026-12-25)


### ⚠ BREAKING CHANGES

* **config:** drop the COPILOT_API_* and other old setting names ([#817](https://github.com/stuffbucket/maximal/issues/817))

### Features

* **diagnostics:** measure Responses reasoning and replay bytes without logging content ([#803](https://github.com/stuffbucket/maximal/issues/803)) ([915549a](https://github.com/stuffbucket/maximal/commit/915549a389bd20fd85799ffd58c4c0fb477e35f9))
* **diagnostics:** record a request spine for runtime tracing ([#844](https://github.com/stuffbucket/maximal/issues/844)) ([226d0c9](https://github.com/stuffbucket/maximal/commit/226d0c9e787d4201de8cdbd831233ad9d14d4c93))
* **diagnostics:** record how response bodies and web-tools turns go on the request spine ([#852](https://github.com/stuffbucket/maximal/issues/852)) ([b7dbaab](https://github.com/stuffbucket/maximal/commit/b7dbaab9e2f34465713f622991bfb50980c10284))
* **figjam:** copy the plugin path and show it in the file manager ([#853](https://github.com/stuffbucket/maximal/issues/853)) ([64ba62a](https://github.com/stuffbucket/maximal/commit/64ba62adfd10f9eaa9e0e37f844e35c695d5af90))
* **figjam:** notify when a panel or agent joins the bridge and say who it is ([#850](https://github.com/stuffbucket/maximal/issues/850)) ([3df0145](https://github.com/stuffbucket/maximal/commit/3df01459ab5661b89d3a5807a75a75516a1b8d22))
* **http:** forward client headers to upstream builders by name ([d56e9d6](https://github.com/stuffbucket/maximal/commit/d56e9d6f3162a47166232ecfe38545201c77806e))
* **http:** forward client headers to upstream builders by name ([057ab0c](https://github.com/stuffbucket/maximal/commit/057ab0c9e1c3065b6d48397561ca0751d6f566fb))


### Bug Fixes

* **auth:** end a reconnect when the account is signed out, and keep renewals on the right host ([b8406a3](https://github.com/stuffbucket/maximal/commit/b8406a33aa79a01a9043678f3927b852482d7900))
* **auth:** end a reconnect when the account is signed out, and keep renewals on the right host ([2e08471](https://github.com/stuffbucket/maximal/commit/2e08471881f2850fa5e1d175090abaa478519e8a))
* **casts:** address review of the assertion ratchet ([1469514](https://github.com/stuffbucket/maximal/commit/1469514dbd69f7d85c8c16ecd0a8e19c86fd74bc))
* **casts:** count each double cast once and harden the baseline ([3cce5d7](https://github.com/stuffbucket/maximal/commit/3cce5d7e3171b19ff6b0cb7ede7274e1d87b3af3))
* **casts:** resolve aliases when counting any, never and laundering casts ([3c7b7a0](https://github.com/stuffbucket/maximal/commit/3c7b7a076526e9b5517f1d621e5dfd1b73047b69))
* **casts:** stop counting a mapped type over a generic as a double cast ([9e9f8cd](https://github.com/stuffbucket/maximal/commit/9e9f8cd11ef8c602ef0cf8feda29f9eb5d698c63))
* **casts:** stop counting a mapped type over a generic as an empty-object laundering cast ([a810e89](https://github.com/stuffbucket/maximal/commit/a810e89f0d4b9b7ec779beac90e5df2e1c3cecf7))
* **casts:** stop dropping the scope argument when no baseline is given ([4a4a8e6](https://github.com/stuffbucket/maximal/commit/4a4a8e63976847eed6071d06109edb8a1b2b33ca))
* **casts:** unbreak main's casts:check in the stream-truncation test ([#842](https://github.com/stuffbucket/maximal/issues/842)) ([8d5e3d7](https://github.com/stuffbucket/maximal/commit/8d5e3d7d7c6e94be32645aae8f3c1ce6ad7be561))
* **copilot:** forward per-turn-control and thinking-display-updates betas ([#820](https://github.com/stuffbucket/maximal/issues/820)) ([124d688](https://github.com/stuffbucket/maximal/commit/124d688162362137b76bc9953457633cbb25c2d2))
* **copilot:** match VS Code's current client identity and beta handling ([#821](https://github.com/stuffbucket/maximal/issues/821)) ([361dc08](https://github.com/stuffbucket/maximal/commit/361dc08294f6d49715482abb1db5e677662e71fb))
* **diagnostics:** keep the request spine's body wrapper transparent to the caller ([#856](https://github.com/stuffbucket/maximal/issues/856)) ([b276f3b](https://github.com/stuffbucket/maximal/commit/b276f3b116391095ddb6c6e2633076de7b0c5492))
* **figjam:** ask the plugin to cancel a call the bridge timed out on ([#848](https://github.com/stuffbucket/maximal/issues/848)) ([5ea89a7](https://github.com/stuffbucket/maximal/commit/5ea89a74fdd2ecc00943ccdcb0e3fe1a9f168209))
* **figjam:** bound queued writes and page lock waits after stalls ([#805](https://github.com/stuffbucket/maximal/issues/805)) ([b842d7b](https://github.com/stuffbucket/maximal/commit/b842d7ba76ebfce1b3600acfc8b4156690859f3d))
* **figjam:** ping panels with a deadline and say in a timeout whether the panel still answers ([#854](https://github.com/stuffbucket/maximal/issues/854)) ([c083bc2](https://github.com/stuffbucket/maximal/commit/c083bc2ba2117b7a43499a55aaebf8f6f31e956c))
* **figjam:** route CLI calls through the selected Maximal profile ([#851](https://github.com/stuffbucket/maximal/issues/851)) ([0d3fd42](https://github.com/stuffbucket/maximal/commit/0d3fd425398e8117f581675f05917b5501d25a45))
* **figjam:** skip image size lookup when sized and bound a hung one ([#847](https://github.com/stuffbucket/maximal/issues/847)) ([4714bb1](https://github.com/stuffbucket/maximal/commit/4714bb1000ce25908d65a692f3721976cb6c20fe))
* **figjam:** tie standalone bridges to their owner and isolate builds ([#808](https://github.com/stuffbucket/maximal/issues/808)) ([9467bf7](https://github.com/stuffbucket/maximal/commit/9467bf79b611ec90acf93ff3779ce77aa0ae62c8))
* **messages:** answer unserved /v1/messages subpaths in Anthropic's error format ([#819](https://github.com/stuffbucket/maximal/issues/819)) ([0bcf47d](https://github.com/stuffbucket/maximal/commit/0bcf47df8f690b7a2bcb7cbf7a44739a4215440e))
* **messages:** send url image sources as URLs and refuse file sources ([0546ca5](https://github.com/stuffbucket/maximal/commit/0546ca5c496bcc1eff6a2ad6a7484d72511fc189))
* **messages:** send url image sources as URLs and refuse file sources ([b93a982](https://github.com/stuffbucket/maximal/commit/b93a982ba0b7b6f78305f66f89247172ddcff98f))
* **models:** preserve unfamiliar capabilities when filling catalog defaults ([#806](https://github.com/stuffbucket/maximal/issues/806)) ([1c8c3a7](https://github.com/stuffbucket/maximal/commit/1c8c3a799a87029aa8f2261693e53a0913245713))
* **models:** read multi-line " values in Modelfiles as Ollama does ([#771](https://github.com/stuffbucket/maximal/issues/771)) ([dd4f1c6](https://github.com/stuffbucket/maximal/commit/dd4f1c6a14d007b34ceac9801596e0e079c9d557))
* **models:** report the prompt cap before the total context window ([#798](https://github.com/stuffbucket/maximal/issues/798)) ([8c36640](https://github.com/stuffbucket/maximal/commit/8c3664061fa2e3b586179841374b27351b302216))
* **plugins:** leave Claude Code MCP entries alone in fresh profiles ([#799](https://github.com/stuffbucket/maximal/issues/799)) ([aa7b68a](https://github.com/stuffbucket/maximal/commit/aa7b68af3cc9aa8ba6abc4c874a2b534387f717e))
* **settings:** align harness setup actions ([#774](https://github.com/stuffbucket/maximal/issues/774)) ([c3e8734](https://github.com/stuffbucket/maximal/commit/c3e873411587ef1f1a7f52f42c0a5386601f487e))
* **sidecar:** hash embedded UI and build inputs before reusing the binary ([#804](https://github.com/stuffbucket/maximal/issues/804)) ([5a62cc4](https://github.com/stuffbucket/maximal/commit/5a62cc49cb7e4107fe1feecd6aa2b36ecd81190f))
* **sidecar:** read optional digest inputs instead of checking for them first ([#855](https://github.com/stuffbucket/maximal/issues/855)) ([da9724c](https://github.com/stuffbucket/maximal/commit/da9724c5fa6d831d5f44623b3d118e31a6be5db1))
* **start:** listen only where MAXIMAL_HOST says, and stop reading HOST ([#776](https://github.com/stuffbucket/maximal/issues/776)) ([53f8a8f](https://github.com/stuffbucket/maximal/commit/53f8a8f46b7335750b649c7c266e302c7af46b9e)), refs [#775](https://github.com/stuffbucket/maximal/issues/775)


### Code Refactoring

* **config:** drop the COPILOT_API_* and other old setting names ([#817](https://github.com/stuffbucket/maximal/issues/817)) ([e6eab1e](https://github.com/stuffbucket/maximal/commit/e6eab1ed56c6716f840661473e772cce672fce3f))

## [0.6.0-rc.2](https://github.com/stuffbucket/maximal/compare/v0.6.0-rc.1...v0.6.0-rc.2) (2026-12-15)


### Features

* **figjam:** dev profiles, port walking, attention dialog and connector activity ([db5d9e5](https://github.com/stuffbucket/maximal/commit/db5d9e5f7315c6f86a604d89284123d7e94ef1bc))
* **figjam:** relay the panel through Maximal's origin on the relay key ([bdc8794](https://github.com/stuffbucket/maximal/commit/bdc87945b643c6ed78fddf3df2f98f34ae5099f9))
* **mcp:** give Maximal's own tools their own App Permissions row ([#721](https://github.com/stuffbucket/maximal/issues/721)) ([d8bbdd4](https://github.com/stuffbucket/maximal/commit/d8bbdd4f0eee216c6dff71df5726a49fa020bb10))
* **mcp:** register Maximal's own tools with each client as maximal ([f7853ad](https://github.com/stuffbucket/maximal/commit/f7853adca46eaa9440a3fe886b63ee6c04f6a88e))
* **models:** add ALIAS to Modelfiles ([af88514](https://github.com/stuffbucket/maximal/commit/af885144622b6ab27be84e11b87f689b56e5bd4b))
* **models:** add num_ctx and max effort to Modelfiles ([cf3c27e](https://github.com/stuffbucket/maximal/commit/cf3c27ed64f1dc515bc871a4e84b06661a0489b6))
* **models:** give each Modelfile a status and never pick between clashing files ([1ef1c39](https://github.com/stuffbucket/maximal/commit/1ef1c399545645da567fcc56c316fbac8c9d4884))
* **models:** list Modelfile aliases in every model list ([dba51e6](https://github.com/stuffbucket/maximal/commit/dba51e640e2f1b82090ba2b6b16460cb12b21e34))
* **models:** load Modelfiles from the app folder ([6592a06](https://github.com/stuffbucket/maximal/commit/6592a06532c5f059fb8d6b93b7f3e28d742c38d6))
* **models:** mark Modelfile rows in /models ([3a242e3](https://github.com/stuffbucket/maximal/commit/3a242e307180be89e89c817bc329df26f8338940))
* **models:** Modelfiles — Ollama-format model setups, aliases, statuses and management ([c3abbcf](https://github.com/stuffbucket/maximal/commit/c3abbcf67af519fbaa2bd3f006c17a62a47dc2c9))
* **models:** parse Modelfiles ([789280d](https://github.com/stuffbucket/maximal/commit/789280d7d1f2fcf5665cdadda8b9620b97d6ea1c))
* **models:** read Ollama's whole Modelfile grammar and apply it per route ([8b91ea4](https://github.com/stuffbucket/maximal/commit/8b91ea45e1e4c2fc66c3790f76007e59e81dfe49))
* **models:** reread Modelfiles on model lists and new client sessions ([790ea41](https://github.com/stuffbucket/maximal/commit/790ea41937b57d56facdf47dea3d181268418e5d))
* **models:** resolve Modelfile names before model mappings ([7f0af01](https://github.com/stuffbucket/maximal/commit/7f0af01f50b299e33bf207e33fe543dfb1e03ddd))
* **models:** serve Modelfile aliases on every inference route ([7f0dcf1](https://github.com/stuffbucket/maximal/commit/7f0dcf11553b34b3151d3b2c47cc45333929a753))
* **models:** watch the Modelfile folder and manage it over the Settings API ([5b84671](https://github.com/stuffbucket/maximal/commit/5b8467198075796c80ef5423c1da299034799107))
* **notify:** tell the person about FigJam, Modelfile, config and Copilot refusal problems ([997d101](https://github.com/stuffbucket/maximal/commit/997d10111cdfad6f378a5306b6fdeb9dc37dfed4))
* **notify:** tell the person about silent failures (connectors, sign-in, client apps, …) ([049c838](https://github.com/stuffbucket/maximal/commit/049c838e70f32d22345bd56a50f66531895169bb))
* **notify:** tell the person how GitHub sign-in and Copilot connection end ([55ad35d](https://github.com/stuffbucket/maximal/commit/55ad35d1a219e1eb1926b5da4a15fde17c50b215))
* **notify:** tell the person when a connector or the plugin runtime stops working ([c9fea99](https://github.com/stuffbucket/maximal/commit/c9fea9912dde9e82efacdcb4545015814349876e))
* **notify:** tell the person when an app's routing can't apply, moved to another profile, or needs a Claude restart ([1d6cea2](https://github.com/stuffbucket/maximal/commit/1d6cea202e309eef577d0255aa5241f79d649ef5))
* notifyUser, with wording, levels and Settings-section routing for sidecar notices ([#747](https://github.com/stuffbucket/maximal/issues/747)) ([a62493d](https://github.com/stuffbucket/maximal/commit/a62493d461542fed48cf53de2dc8cc666fd7940a))
* **pi:** add a table model picker with names and prices ([8a4ddff](https://github.com/stuffbucket/maximal/commit/8a4ddffc8fe8649102cd0782671644fe4519dc74))
* **pi:** add managed Pi integration ([153678d](https://github.com/stuffbucket/maximal/commit/153678d64a6823af7ffd3a2c5a181712e08863a9))
* **pi:** add reversible profile-owned provider provisioning ([8d45bbe](https://github.com/stuffbucket/maximal/commit/8d45bbef7e2f32229d0e6b1b29e3cd4f9df6638c))
* **pi:** add Settings onboarding through registry-driven app toggles ([40e2ee4](https://github.com/stuffbucket/maximal/commit/40e2ee434bd7a2586988340d4e552638b0b64046))
* **pi:** sync Copilot catalog and pricing into existing configuration ([4a70fa4](https://github.com/stuffbucket/maximal/commit/4a70fa402033737b8f4e98dd53d32636fa17e5f3))
* **pi:** wire installation discovery and managed catalog lifecycle ([cc1f41d](https://github.com/stuffbucket/maximal/commit/cc1f41de44212ddd5735e472d81b627c8820e3f6))
* **server:** add /healthz, /readyz and /health endpoints ([#723](https://github.com/stuffbucket/maximal/issues/723)) ([348d26b](https://github.com/stuffbucket/maximal/commit/348d26b276eb8761a04338d7c8d8332e380db39c))
* **settings:** show Modelfiles as a table with a detail dialog, like Connectors ([865c12f](https://github.com/stuffbucket/maximal/commit/865c12f902af5361ffb8fa6944c0ce932c290776))
* **settings:** show Modelfiles on the Models screen ([d02e442](https://github.com/stuffbucket/maximal/commit/d02e44220e456515425a960b40107bf2070f3454))
* **shell:** native macOS notifications with real permission and delivery status, and a Notifications setting ([#736](https://github.com/stuffbucket/maximal/issues/736)) ([c523a3c](https://github.com/stuffbucket/maximal/commit/c523a3c4968772dbb0e4205606c1b8e6fee58eb4))


### Bug Fixes

* **auth:** hold requests while Maximal reconnects to Copilot ([9978a89](https://github.com/stuffbucket/maximal/commit/9978a89e7acb6bb9bccc742c6eaedbff8785c2b6)), refs [#757](https://github.com/stuffbucket/maximal/issues/757)
* **auth:** keep a valid sign-in on a Copilot 401, and hold requests while Maximal reconnects ([c4f6b05](https://github.com/stuffbucket/maximal/commit/c4f6b05061ba9dc4dd09277c8ec31603018d8dca))
* **auth:** mint a new Copilot token on a 401 instead of signing out ([0bf7440](https://github.com/stuffbucket/maximal/commit/0bf74407fb0bdb7d38105cc52cc9dd71642e5fc6)), refs [#759](https://github.com/stuffbucket/maximal/issues/759)
* **auth:** pick up a sign-in written by maximal auth in a running sidecar ([03b4ce5](https://github.com/stuffbucket/maximal/commit/03b4ce5727bc2ca77b4394b3f82758e65249d740))
* **auth:** point revoked-token messages at Maximal's own sign-in ([a103d8a](https://github.com/stuffbucket/maximal/commit/a103d8a1a5a42afbf4e4b4f67a7ecad56b9a11e6))
* **auth:** show the sign-in notice when the active account needs signing in again ([#748](https://github.com/stuffbucket/maximal/issues/748)) ([642a299](https://github.com/stuffbucket/maximal/commit/642a2999967cbf54d4b76374a4072a9468fe7c96))
* **claude-desktop:** reclaim matching live routes ([22b80a2](https://github.com/stuffbucket/maximal/commit/22b80a250dbd6e4fbde2549cc5f089520f4716d8))
* **claude-desktop:** reclaim matching live routes ([8945ec3](https://github.com/stuffbucket/maximal/commit/8945ec3d56a95fb50a633977ee8978e227a283dd))
* **connector-kit:** await upstream pool disposal ([#691](https://github.com/stuffbucket/maximal/issues/691)) ([95eb370](https://github.com/stuffbucket/maximal/commit/95eb370d348a57733a7e0b84d0c5a034e4631dc9))
* **dashboard:** refresh quotas on auth changes and polish previews ([2a6e232](https://github.com/stuffbucket/maximal/commit/2a6e2329cf0f589e633394a01c2afc807daf18e7))
* **figjam:** keep the relay key across Maximal restarts ([#725](https://github.com/stuffbucket/maximal/issues/725)) ([9c8d6a0](https://github.com/stuffbucket/maximal/commit/9c8d6a01ff2aa3e5d700f6bb4ab0ed1cd8c78ef4))
* log Copilot inference socket closures ([d0676b0](https://github.com/stuffbucket/maximal/commit/d0676b0e49df2a4ff5789374b192cd85b45701ed))
* **mcp:** block Maximal's own tools from a caller every connector blocks ([6ca8405](https://github.com/stuffbucket/maximal/commit/6ca84052b04c7add4a660a4bc0c5e376e4b1c3aa))
* **mcp:** guard Maximal's own maximal_api tool and its client entries (6/6) ([999da91](https://github.com/stuffbucket/maximal/commit/999da91d24bf0939060b906f440475562593ebd1))
* **mcp:** guard Maximal's own maximal_api tool and its client entries (6/6) ([50bb5b4](https://github.com/stuffbucket/maximal/commit/50bb5b445eb0d6377335d8d3236e5e32de2c6f96))
* **messages:** default reasoning effort to medium ([5f7e358](https://github.com/stuffbucket/maximal/commit/5f7e3582b4b4f64a649111d765e84d46518783c2))
* **messages:** honor the client's reasoning effort ([d00cc65](https://github.com/stuffbucket/maximal/commit/d00cc657e3ac09f4d0dd016a3a4ffa3496531552))
* **messages:** honor the client's reasoning effort ([1fa8bfb](https://github.com/stuffbucket/maximal/commit/1fa8bfbaf070755c432ef213f0828d6006193fa7))
* **modelfiles:** never replace a file on PUT; maximal_api answers aren't errors ([a6cc1ab](https://github.com/stuffbucket/maximal/commit/a6cc1ab27d0fc5faed7aae5490e7cbc90fc24a4f))
* **models:** apply a Modelfile's effort only where the transport takes it ([1dda08e](https://github.com/stuffbucket/maximal/commit/1dda08e8694222e837d0f5bd342046dfc2c9302f))
* **models:** cap Modelfile names at 80 characters ([95da222](https://github.com/stuffbucket/maximal/commit/95da222b435d6b836e48de899772917a640e8690))
* **models:** check num_ctx against Copilot's prompt limit too ([590917e](https://github.com/stuffbucket/maximal/commit/590917e8b82d7e3fa4db5799ab5169f062d7e928))
* **models:** close ALIAS gaps found in review ([46a59e7](https://github.com/stuffbucket/maximal/commit/46a59e7d3235d2213123cb0a67d06edd695dff14))
* **models:** harden Modelfile parsing, context lookup and the settings engine (1/6) ([b6bfd36](https://github.com/stuffbucket/maximal/commit/b6bfd366cb49996c1b155b24f8cd811b17fd5933))
* **models:** harden Modelfile parsing, context lookup and the settings engine (1/6) ([6ce4e2b](https://github.com/stuffbucket/maximal/commit/6ce4e2b4cfa402d6898f45d8ab0483a6a71cd10c))
* **models:** keep a Modelfile's none effort for Responses models ([7584c4e](https://github.com/stuffbucket/maximal/commit/7584c4e0a4343ce6bed556ee552a272c993e2115))
* **models:** keep Modelfile names, statuses and model lists right at the edges (2/6) ([8de0201](https://github.com/stuffbucket/maximal/commit/8de02018d1e409b06e6352ab23f450f8c860d824))
* **models:** keep Modelfile names, statuses and model lists right at the edges (2/6) ([02180db](https://github.com/stuffbucket/maximal/commit/02180dbb5449ae60c1fc72f5c1441152c221ca17))
* **models:** keep Modelfile settings true to the route they take ([e987551](https://github.com/stuffbucket/maximal/commit/e98755153271cc493b666e370b54a324137d65d5))
* **models:** keep the Modelfile's folder out of the 400 body ([8370553](https://github.com/stuffbucket/maximal/commit/837055361268df2d58f38fb8fae2d93dfc117a29))
* **models:** learn only real refusals and resend what was sent (3/6) ([32d08ea](https://github.com/stuffbucket/maximal/commit/32d08ea8645f50d3217ac1cf26b1e77b2d0ae669))
* **models:** learn only real refusals and resend what was sent (3/6) ([0eb1582](https://github.com/stuffbucket/maximal/commit/0eb15825558f86d07e52e235c0ea27278fb53460))
* **models:** let a Modelfile's effort replace the client's on every path ([fae64fe](https://github.com/stuffbucket/maximal/commit/fae64fed31f1fb28a4b41ecf49483e3edd83cc0c))
* **models:** list exactly the Modelfiles that resolve ([d5dfc3b](https://github.com/stuffbucket/maximal/commit/d5dfc3b797a88782d2f58cb6d2fe305e7867ac0e))
* **models:** prefer FROM for num_ctx and count tokens against it ([37e6362](https://github.com/stuffbucket/maximal/commit/37e6362ca96e88d57aeb5a4fde14e89a847d9011))
* **models:** read a Modelfile's mtime and text from one handle ([5adda3c](https://github.com/stuffbucket/maximal/commit/5adda3ce73464de65613d09c862cf6a078969b40))
* **models:** warn when a Modelfile's FROM can't be used ([a75733d](https://github.com/stuffbucket/maximal/commit/a75733da6a71535e1e01eb9f3b9bb629c0b24c20))
* **notify:** tell one Copilot outage once, not as both unreachable and a server error ([04b225f](https://github.com/stuffbucket/maximal/commit/04b225fa7a270e4bce3a1fa384456787bb5e21cc))
* **pi:** align integration with current toolchain ([53712e4](https://github.com/stuffbucket/maximal/commit/53712e45ececd2fb98a9d141940b662ce1d4d2e3))
* **pi:** bind catalog subscribers to lifecycle targets ([64bf03c](https://github.com/stuffbucket/maximal/commit/64bf03cf47375feba57bf4accf5c9539b8da9053))
* **pi:** bind discovery reads to validated files ([1655919](https://github.com/stuffbucket/maximal/commit/1655919719fef2ba09fc1c601cd9ee32d64100f2))
* **pi:** harden discovery and recovery ([dc79f40](https://github.com/stuffbucket/maximal/commit/dc79f40880a1755a44e0fb970c7ddc415874faaf))
* **pi:** preserve ownership and external edits across model refreshes ([c84d167](https://github.com/stuffbucket/maximal/commit/c84d1677025febeba0ddb3b2fdd7c9d0eb0a351d))
* **plugins:** recover runner liveness after sleep across all plugins ([#768](https://github.com/stuffbucket/maximal/issues/768)) ([361fdde](https://github.com/stuffbucket/maximal/commit/361fdde16f37a29fb3b569f4e46d4088daf89866))
* **sessions:** scope connector activity to the plugin gateway that ran it ([596be6e](https://github.com/stuffbucket/maximal/commit/596be6ee310386998bea245cef9a2ed59e55536b))
* **settings:** clarify gateway confirmation ([5b32c02](https://github.com/stuffbucket/maximal/commit/5b32c028d5891f293f5deed23821a84baf5c018b))
* **settings:** keep takeover question together ([e2fa3b7](https://github.com/stuffbucket/maximal/commit/e2fa3b707a069277687fdd9a16fa74dfd92d57d5))
* **settings:** let the Modelfiles Settings API only move files, never replacing one (4/6) ([98a8aa7](https://github.com/stuffbucket/maximal/commit/98a8aa7b62f8a83352b03334d50d394fb98ad0f0))
* **settings:** let the Modelfiles Settings API only move files, never replacing one (4/6) ([d045424](https://github.com/stuffbucket/maximal/commit/d0454248e3be7b7106dd8f8cccc7d331ad05f92a))
* **settings:** shorten Claude gateway takeover copy ([c43cc37](https://github.com/stuffbucket/maximal/commit/c43cc3787aec10c882977d66dad2bceaf9986143))
* **settings:** show Modelfile twins and follow the folder only on the Models tab (5/6) ([c884139](https://github.com/stuffbucket/maximal/commit/c884139604779bf7c3d5b04e4fc73942412f7d83))
* **settings:** show Modelfile twins and follow the folder only on the Models tab (5/6) ([52933fd](https://github.com/stuffbucket/maximal/commit/52933fd1b5ee43694e0244b4188868f19ac57a1a))
* **settings:** validate shared wire contracts ([#744](https://github.com/stuffbucket/maximal/issues/744)) ([234dea3](https://github.com/stuffbucket/maximal/commit/234dea3421a343c9d058b8226f09db09f53217da)), refs [#728](https://github.com/stuffbucket/maximal/issues/728) [#729](https://github.com/stuffbucket/maximal/issues/729) [#730](https://github.com/stuffbucket/maximal/issues/730)
* **shell:** allow set_main_surface and save_text_file from the Settings webview ([#742](https://github.com/stuffbucket/maximal/issues/742)) ([cb606fe](https://github.com/stuffbucket/maximal/commit/cb606fec0efb517fa509959620548512e28d0673))
* **shell:** close notification permission races ([#756](https://github.com/stuffbucket/maximal/issues/756)) ([35b5e6f](https://github.com/stuffbucket/maximal/commit/35b5e6f21ec30143565f4e405f7ab18c40180e45))
* **shell:** coordinate notification permission requests ([#754](https://github.com/stuffbucket/maximal/issues/754)) ([c439002](https://github.com/stuffbucket/maximal/commit/c4390028635d1a6a7c251fb78e77781b1bf3fef4))
* **shell:** keep panics out of Objective-C boundaries (setup, reopen, page load, sync commands) ([#741](https://github.com/stuffbucket/maximal/issues/741)) ([a692bac](https://github.com/stuffbucket/maximal/commit/a692bacbf51cc501d9c4f04d01633396a4b30d17))
* **shell:** make sidecar restarts safe against failed spawns, stale crash handlers and overlapping requests ([#767](https://github.com/stuffbucket/maximal/issues/767)) ([cc72914](https://github.com/stuffbucket/maximal/commit/cc729145dfe7476e02d4d3e435e417030d95017c))
* **shell:** reset crash budget on deliberate respawn ([#753](https://github.com/stuffbucket/maximal/issues/753)) ([8914e8d](https://github.com/stuffbucket/maximal/commit/8914e8d00efda3d8490c58b6f80715a692ff1669))
* **shell:** restart the sidecar after a crash and say so truthfully ([#746](https://github.com/stuffbucket/maximal/issues/746)) ([d323cfb](https://github.com/stuffbucket/maximal/commit/d323cfb489049fd58e314040bf6789aa4fa39602))
* **shell:** restore window state on the main thread to avoid a Settings-open deadlock ([#708](https://github.com/stuffbucket/maximal/issues/708)) ([a2426ee](https://github.com/stuffbucket/maximal/commit/a2426ee589e9db26b6e06093a202af33c483197c))
* **shell:** Tauri 2.12.7 and security lockfile updates ([#745](https://github.com/stuffbucket/maximal/issues/745)) ([774de22](https://github.com/stuffbucket/maximal/commit/774de22a4657be0b0d85ff900ce099a36be47008))
* **storybook:** sync app profile contract ([930df29](https://github.com/stuffbucket/maximal/commit/930df29f21f2b679b6fb0a85de267967f54ac1d8))


### Miscellaneous Chores

* release 0.6.0-rc.2 ([769717a](https://github.com/stuffbucket/maximal/commit/769717a28a02f91530e370133e4ea2987802c63a))

## [0.6.0-rc.1](https://github.com/stuffbucket/maximal/compare/v0.5.2...v0.6.0-rc.1) (2026-11-18)


### ⚠ BREAKING CHANGES

* **plugins:** the MCP broker (`maximal-mcp-broker`) and the `maximal mcp` command are removed; Maximal no longer brokers arbitrary stdio MCP servers or writes Claude Desktop MCP entries (it removes the broker entries it wrote). Connectors now run in-process as built-in plugins, served at `/mcp/<id>` and managed in Settings → Integrations → Connectors. Work IQ is the first connector: turn it on there (see docs/workiq.md). A Work IQ set up through the broker is carried over once on first start, with its Claude Code choice.

### Features

* add app permissions, MCP aggregation, and assets ([ab350fe](https://github.com/stuffbucket/maximal/commit/ab350fe361432fdc0a8b81591e61ad368a72cad5))
* add app permissions, MCP aggregation, and assets ([#666](https://github.com/stuffbucket/maximal/issues/666)) ([82b59f9](https://github.com/stuffbucket/maximal/commit/82b59f93ff07888fde7ac93e2bb3e6f5bc281cb4))
* **budget:** activity over any range at parity with the Dashboard, and a limit timeline ([#635](https://github.com/stuffbucket/maximal/issues/635)) ([ecbdf07](https://github.com/stuffbucket/maximal/commit/ecbdf073f227b71c83b2b90c571b0791334106b3))
* **budget:** add budget limits config and spend status API ([#607](https://github.com/stuffbucket/maximal/issues/607)) ([265054f](https://github.com/stuffbucket/maximal/commit/265054fce185785f68817140ded1045f3009ff29))
* **budget:** enforce spend limits with provider-scoped usage ([#626](https://github.com/stuffbucket/maximal/issues/626)) ([4411ee2](https://github.com/stuffbucket/maximal/commit/4411ee2f5dfc55c00462939c1ff0144950b4b536))
* **budget:** pause sessions at a limit until it's cleared ([#643](https://github.com/stuffbucket/maximal/issues/643)) ([337973d](https://github.com/stuffbucket/maximal/commit/337973de71fa43a5356206aa5de8d5034b9a2e03))
* **budget:** refresh provider allowances on demand and ask before going over ([#640](https://github.com/stuffbucket/maximal/issues/640)) ([7236f34](https://github.com/stuffbucket/maximal/commit/7236f341925d4ef0027253d3a9154258b40f9d6f))
* **budget:** reusable filters and import/export of rules ([#637](https://github.com/stuffbucket/maximal/issues/637)) ([f1533e7](https://github.com/stuffbucket/maximal/commit/f1533e72a350f6b5791a3422028ebfb4c2df953b))
* **budget:** rolling and every-N-hours resets with plan and persona presets ([#633](https://github.com/stuffbucket/maximal/issues/633)) ([cd5881c](https://github.com/stuffbucket/maximal/commit/cd5881c9c06d997fa7b5fe5a031c86955f925e7f))
* **budget:** token-based limits and limits that apply only when you're away ([#641](https://github.com/stuffbucket/maximal/issues/641)) ([ed28db7](https://github.com/stuffbucket/maximal/commit/ed28db7d7498c164a09c43d7d72110c169108b68))
* **budget:** what-if modelling and budgets from sessions ([#638](https://github.com/stuffbucket/maximal/issues/638)) ([1ab2cd2](https://github.com/stuffbucket/maximal/commit/1ab2cd23f4606fa006b7f472608ef61d8ddd6a18))
* **claude-desktop:** list and select config-library profiles ([#680](https://github.com/stuffbucket/maximal/issues/680)) ([4ae9e1e](https://github.com/stuffbucket/maximal/commit/4ae9e1e821babd71972def4d1f0629b4787212cb))
* **claude-desktop:** use managed MCP projection ([#681](https://github.com/stuffbucket/maximal/issues/681)) ([d2e4cd7](https://github.com/stuffbucket/maximal/commit/d2e4cd76a953142678a47610a7b518441e4a4abf))
* **connectors:** add app picker ([#647](https://github.com/stuffbucket/maximal/issues/647)) ([783a517](https://github.com/stuffbucket/maximal/commit/783a517a50d7ec010880f5df4ce91bfa06d34546))
* **connectors:** ask permission and visible blocked tools ([ad962b8](https://github.com/stuffbucket/maximal/commit/ad962b8aa24b776b03f1a1efd28898adfc3e691c))
* **connectors:** manifest-driven connectors with tool permissions ([8dfec47](https://github.com/stuffbucket/maximal/commit/8dfec47131fe3ce93267ee0caa54aa726892510a))
* **connectors:** seal MCP OAuth sign-ins like Entra's token cache ([cfc7094](https://github.com/stuffbucket/maximal/commit/cfc7094c2e5be51ecb47f7ab6177c57e4c1a3028))
* **connectors:** seal the Entra token cache with a key in the OS credential store ([77679a0](https://github.com/stuffbucket/maximal/commit/77679a0d601bc315cce1216b89edf7a40f7aab80))
* **connectors:** write Claude Code entries directly as maximal-&lt;id&gt; ([14ca11d](https://github.com/stuffbucket/maximal/commit/14ca11dac6da41508ad6139958f9d3bcd5079181))
* **figjam:** approve FigJam panels from the tray ([#621](https://github.com/stuffbucket/maximal/issues/621)) ([1eb542d](https://github.com/stuffbucket/maximal/commit/1eb542d6aec58a47d97fee923c7959ae2bcd8e5c))
* **figjam:** bring the FigJam agent into packages ([a98af07](https://github.com/stuffbucket/maximal/commit/a98af07da22ce898b213e7ecfb662cf7044db1bb))
* **figjam:** bring the FigJam agent into packages, with comments via a Figma token ([4a04370](https://github.com/stuffbucket/maximal/commit/4a0437039d1aba1fdc6301605021f62bb76ec5dd))
* **figjam:** run the FigJam bridge from a built-in plugin with pairing in Integrations ([#617](https://github.com/stuffbucket/maximal/issues/617)) ([9a00a6c](https://github.com/stuffbucket/maximal/commit/9a00a6c76ed2b300ea9fa436dbfa2818f385d1fa))
* **messages:** run plugin server tools in the /v1/messages loop ([#620](https://github.com/stuffbucket/maximal/issues/620)) ([16c28b0](https://github.com/stuffbucket/maximal/commit/16c28b0f495cc0802d9be7cdccb682637a082ac5))
* **plugins:** add an operation registry service ([#616](https://github.com/stuffbucket/maximal/issues/616)) ([e27c4d0](https://github.com/stuffbucket/maximal/commit/e27c4d0ee3128a354b9f58ab230b726ef30d8660))
* **plugins:** add an upstream provider registry with Copilot as the first provider ([#618](https://github.com/stuffbucket/maximal/issues/618)) ([74db571](https://github.com/stuffbucket/maximal/commit/74db571c914aaf0b17f0bac84d2432c686dce177))
* **plugins:** add decide and classify server tools ([#627](https://github.com/stuffbucket/maximal/issues/627)) ([a656fe2](https://github.com/stuffbucket/maximal/commit/a656fe2557abe0a68b64d2bd80388844fb4f88c4))
* **plugins:** add image generation and editing server tools ([#630](https://github.com/stuffbucket/maximal/issues/630)) ([bcd9cca](https://github.com/stuffbucket/maximal/commit/bcd9cca17ce726290982a6f2f2ec4285d17a1431))
* **plugins:** add managed plugin generations ([ee7b410](https://github.com/stuffbucket/maximal/commit/ee7b41032ab700d1147b38c8b3eadcc9d9f9ad71))
* **plugins:** add managed plugin generations ([#651](https://github.com/stuffbucket/maximal/issues/651)) ([cc777ac](https://github.com/stuffbucket/maximal/commit/cc777ac0ba3ebe144b136470ee78fa05d6eec2ed))
* **plugins:** cordis plugin host with an in-process Work IQ plugin ([c3e276c](https://github.com/stuffbucket/maximal/commit/c3e276cebcb9e42ea924613fdae98324d79c5314))
* **plugins:** let the host provide app services and list model plugins ([#614](https://github.com/stuffbucket/maximal/issues/614)) ([09f7fc4](https://github.com/stuffbucket/maximal/commit/09f7fc4bf78cacf01e79557a45a34bee991ad314))
* **plugins:** native notifications from plugins ([e1a4bea](https://github.com/stuffbucket/maximal/commit/e1a4bea5bed952ecadad17d6a9f4e7f605a16057))
* **plugins:** retire the MCP broker and `maximal mcp` for in-process plugins ([91c4311](https://github.com/stuffbucket/maximal/commit/91c43115e19610ecc28ca45c09d148fb3bb92baa))
* **plugins:** serve decisions and systemone through capability plugins ([#624](https://github.com/stuffbucket/maximal/issues/624)) ([5797126](https://github.com/stuffbucket/maximal/commit/579712666282722177188288ba5b4e72603775de))
* **plugins:** serve image generation and edits through a capability plugin ([#625](https://github.com/stuffbucket/maximal/issues/625)) ([94b718e](https://github.com/stuffbucket/maximal/commit/94b718ea1427354de75bd393dff7821f3f0cb52a))
* **proxy:** serve Copilot image and decision models ([#604](https://github.com/stuffbucket/maximal/issues/604)) ([8c8d017](https://github.com/stuffbucket/maximal/commit/8c8d017cf2cad9c9b24ed0004f9d3119adabfe37))
* **proxy:** tell signed-out clients to sign in instead of a bare 401 ([#595](https://github.com/stuffbucket/maximal/issues/595)) ([a128576](https://github.com/stuffbucket/maximal/commit/a128576a2bcefc60772097b645832f71dfd5484d))
* redesign About dialog and add Windows developer tooling ([#596](https://github.com/stuffbucket/maximal/issues/596)) ([84c7def](https://github.com/stuffbucket/maximal/commit/84c7defd4f48b1a8dd65338e6414d4f1a1cf49d3))
* **settings:** confirm updates and integration restarts ([72f523a](https://github.com/stuffbucket/maximal/commit/72f523aa815063cf26ec29f2086e75cf77799268))
* **settings:** confirm updates and integration restarts ([7f14904](https://github.com/stuffbucket/maximal/commit/7f14904fd8f706e3125f615ea6b1d561fd18253f))
* **settings:** mark connectors an app already runs itself ([a9f4261](https://github.com/stuffbucket/maximal/commit/a9f42614877a4ee91c42de2d54a245b655ec715c))
* **shell:** add a Budget window ([#631](https://github.com/stuffbucket/maximal/issues/631)) ([6415aec](https://github.com/stuffbucket/maximal/commit/6415aec0bad65bf5bd57e32e67f1d6b758acabaa))
* **shell:** build rules from sessions and see rules on models ([#644](https://github.com/stuffbucket/maximal/issues/644)) ([f75a85e](https://github.com/stuffbucket/maximal/commit/f75a85e7fb6b3cf66ac207dfb87a7da49fd61630))
* **shell:** report screen lock and idle time to the sidecar ([#632](https://github.com/stuffbucket/maximal/issues/632)) ([754e420](https://github.com/stuffbucket/maximal/commit/754e4202a367ecaf385c4886af183c83b96f3a3f))
* **shell:** Rules activity over any range, at parity with the Dashboard ([#639](https://github.com/stuffbucket/maximal/issues/639)) ([97b2ccf](https://github.com/stuffbucket/maximal/commit/97b2ccfefe28806b88888168d58fb26e22fcae7b))
* **shell:** see how each rule performs and model a rule before saving it ([#642](https://github.com/stuffbucket/maximal/issues/642)) ([1f3bacc](https://github.com/stuffbucket/maximal/commit/1f3bacc8934558daf51f2fd4b29fd4ec1dfab4dc))


### Bug Fixes

* address platform review findings ([7bb13cf](https://github.com/stuffbucket/maximal/commit/7bb13cfd20867b8c13b76d8414500fb42787b576))
* **budget:** make provisional accounting crash-safe ([#645](https://github.com/stuffbucket/maximal/issues/645)) ([76a3136](https://github.com/stuffbucket/maximal/commit/76a3136f9b3781fc7ef654826bc8d4653c084985))
* **ci:** restore Linux shell cache build ([#674](https://github.com/stuffbucket/maximal/issues/674)) ([7b29070](https://github.com/stuffbucket/maximal/commit/7b29070b1f9d71db849fd9a1b85c44e55ba5b740)), refs [#673](https://github.com/stuffbucket/maximal/issues/673)
* **ci:** stabilize budget and auth tests ([53ad35d](https://github.com/stuffbucket/maximal/commit/53ad35d5df5c7a12adb12097b351a3a78de6a4ed))
* **claude-desktop:** recover stale ownership and allow explicit takeover ([#679](https://github.com/stuffbucket/maximal/issues/679)) ([0eddb69](https://github.com/stuffbucket/maximal/commit/0eddb69b4e66a07beadaf9126001a42207fa7d8e))
* **connectors:** harden token handling, auth races and backpressure after review ([8164f33](https://github.com/stuffbucket/maximal/commit/8164f339d04f4812b0624303938873fbfb8596a5))
* **connectors:** sealed sign-ins survive store trouble and connector rebuilds ([677ff2b](https://github.com/stuffbucket/maximal/commit/677ff2b5adbad29f53bae335128e67f722ee9397))
* **copilot:** normalize catalog pricing metadata ([#594](https://github.com/stuffbucket/maximal/issues/594)) ([fb19d33](https://github.com/stuffbucket/maximal/commit/fb19d33d00a2dff08f99a2fa2f680a764aac9a03))
* **dashboard:** recover usage after failures and show it as unavailable instead of an error ([#608](https://github.com/stuffbucket/maximal/issues/608)) ([a5743f5](https://github.com/stuffbucket/maximal/commit/a5743f5574407d98fcbed208c0662d51c20e6e44))
* **deps:** update follow-redirects in the MCP broker for its security advisory ([#599](https://github.com/stuffbucket/maximal/issues/599)) ([a0b0ee0](https://github.com/stuffbucket/maximal/commit/a0b0ee0218adc75beca72da87739b48702851dd8))
* **deps:** update ip-address, minimatch and rustls for their security advisories ([#603](https://github.com/stuffbucket/maximal/issues/603)) ([5cfbf22](https://github.com/stuffbucket/maximal/commit/5cfbf22a557795f0f16a54213b16564155e98aa3))
* **figjam:** add Maximal mark and satisfy CodeQL ([#678](https://github.com/stuffbucket/maximal/issues/678)) ([43a4102](https://github.com/stuffbucket/maximal/commit/43a4102a30f41c369e5715b0a9c5787689a5ecef))
* **figjam:** address CodeQL alerts from the FigJam packaging ([#610](https://github.com/stuffbucket/maximal/issues/610)) ([53c4c84](https://github.com/stuffbucket/maximal/commit/53c4c8460d3973bd8e05a1ced2655133ebb3a001))
* **figjam:** guard run_code's tool calls and pin relayed calls to agent actors ([d978a71](https://github.com/stuffbucket/maximal/commit/d978a713f4f0d0e08525ea4c82cbbd36393e6952))
* **figjam:** harden generated plugin setup and pairing ([#677](https://github.com/stuffbucket/maximal/issues/677)) ([25e558e](https://github.com/stuffbucket/maximal/commit/25e558e737c9e8441fec79a28e7118a84a9112a0)), refs [#669](https://github.com/stuffbucket/maximal/issues/669) [#670](https://github.com/stuffbucket/maximal/issues/670) [#671](https://github.com/stuffbucket/maximal/issues/671)
* **models:** decouple aliases and clarify signed-out states ([#623](https://github.com/stuffbucket/maximal/issues/623)) ([4b59f10](https://github.com/stuffbucket/maximal/commit/4b59f1025975ca465189f8e4b57077346d73435d))
* **plugins:** converge plugins in record order so registrations are deterministic ([#622](https://github.com/stuffbucket/maximal/issues/622)) ([40dc58d](https://github.com/stuffbucket/maximal/commit/40dc58d48c6481b2e6469f10c8375bb6d777eeba))
* **plugins:** tell Settings when Claude Code routing turns on or off ([ec60d31](https://github.com/stuffbucket/maximal/commit/ec60d31c1981c990b061f7b0c267d8a297f08c55))
* repair usage migration and connector picker ([#649](https://github.com/stuffbucket/maximal/issues/649)) ([5dd91df](https://github.com/stuffbucket/maximal/commit/5dd91dff268592578d922a4c7499515786463e14))
* **responses:** send an error event when the upstream stream throws mid-flight ([d87cd1d](https://github.com/stuffbucket/maximal/commit/d87cd1de74c9f42496948232d130ac1f556af054))
* **responses:** send an error event when the upstream stream throws mid-flight ([b2492cb](https://github.com/stuffbucket/maximal/commit/b2492cb071bff62d9558e8920bc00f708f03354e))
* **responses:** send the vision header for images in tool results ([#648](https://github.com/stuffbucket/maximal/issues/648)) ([3d8c801](https://github.com/stuffbucket/maximal/commit/3d8c8019e7229c7426a04d109cb5a422d876d2d3))
* **settings:** authenticate headless browser access ([#676](https://github.com/stuffbucket/maximal/issues/676)) ([a07965e](https://github.com/stuffbucket/maximal/commit/a07965ec37485e13d1c6c8e95a558727b5174101))
* **shell:** make the budget amount forgiving and keep the limit editor open on errors ([#634](https://github.com/stuffbucket/maximal/issues/634)) ([8feb37f](https://github.com/stuffbucket/maximal/commit/8feb37fd0dc77e4a8fc9e34e2c7a558e90991963))
* **skills:** harden UI layout verification ([#650](https://github.com/stuffbucket/maximal/issues/650)) ([fcaec4d](https://github.com/stuffbucket/maximal/commit/fcaec4dc12a1259363fd00e6a6b3220770821c21))
* **storybook:** handle occupied dev ports ([#646](https://github.com/stuffbucket/maximal/issues/646)) ([1dc6d55](https://github.com/stuffbucket/maximal/commit/1dc6d552d8a0378d98c93b2df3d66aabac63eefb))

## [0.5.2](https://github.com/stuffbucket/maximal/compare/v0.5.2-rc.4...v0.5.2) (2026-11-04)


### Bug Fixes

* **shell:** clarify quit disconnection warning ([#591](https://github.com/stuffbucket/maximal/issues/591)) ([e3a4b1b](https://github.com/stuffbucket/maximal/commit/e3a4b1be95713ee27140fb988a3abc64665d28c3))

## [0.5.2-rc.4](https://github.com/stuffbucket/maximal/compare/v0.5.2-rc.3...v0.5.2-rc.4) (2026-11-04)


### Bug Fixes

* improve Windows setup and release workflows ([99b7687](https://github.com/stuffbucket/maximal/commit/99b76879838f546fbfc5c0a364cd019a6a2b0385))

## [0.5.2-rc.3](https://github.com/stuffbucket/maximal/compare/v0.5.2-rc.2...v0.5.2-rc.3) (2026-11-04)


### Bug Fixes

* **shell:** align Windows taskbar and close behavior ([#586](https://github.com/stuffbucket/maximal/issues/586)) ([c506648](https://github.com/stuffbucket/maximal/commit/c506648cb6945f995fc3a850a93487b08f49b31a))

## [0.5.2-rc.2](https://github.com/stuffbucket/maximal/compare/v0.5.1...v0.5.2-rc.2) (2026-11-04)


### Bug Fixes

* **shell:** harden Windows lifecycle and unified window states ([#583](https://github.com/stuffbucket/maximal/issues/583)) ([c4b0777](https://github.com/stuffbucket/maximal/commit/c4b07773c818dc363f4aeab687cccad43a1f3fb0))
* **shell:** repair Windows lifecycle behavior ([215d4a3](https://github.com/stuffbucket/maximal/commit/215d4a392a06d99e6736ddcd7c7f46367706d304))

## [0.5.1](https://github.com/stuffbucket/maximal/compare/v0.5.0...v0.5.1) (2026-11-03)


### Bug Fixes

* **app:** persist Claude Auto model ownership ([#577](https://github.com/stuffbucket/maximal/issues/577)) ([2fd30d0](https://github.com/stuffbucket/maximal/commit/2fd30d0082740c48535a57d59784586d0aeee788))
* **app:** redesign sessions list ([#575](https://github.com/stuffbucket/maximal/issues/575)) ([a15f996](https://github.com/stuffbucket/maximal/commit/a15f996e7d271775ac96d048c11bb5d93732e4ee))

## [0.5.0](https://github.com/stuffbucket/maximal/compare/v0.4.48...v0.5.0) (2026-11-02)


### Features

* **app:** isolate Tauri runtime profiles ([#568](https://github.com/stuffbucket/maximal/issues/568)) ([ade782d](https://github.com/stuffbucket/maximal/commit/ade782d43d13dff5461c7517122df23ee37c8ea6))
* **app:** unify surfaces and configure Claude Code Auto ([#573](https://github.com/stuffbucket/maximal/issues/573)) ([72f1248](https://github.com/stuffbucket/maximal/commit/72f1248728070251cc39dc459f9a8fe47a559814))
* **claude-code:** manage catalog-driven Auto model defaults ([a014d21](https://github.com/stuffbucket/maximal/commit/a014d214aff383aa50eeb97eac90c8a53b1ef88f))
* **config:** store Claude Code auto model overrides ([7fcd868](https://github.com/stuffbucket/maximal/commit/7fcd8683ab85c150ce4ca4bea90e8c1a69514d0a))
* **dashboard:** live sessions card and session table ([#559](https://github.com/stuffbucket/maximal/issues/559)) ([1bc7eaa](https://github.com/stuffbucket/maximal/commit/1bc7eaad0f9d11370959b190aed4845347c2ec15))
* **dashboard:** visualize live token flow ([#567](https://github.com/stuffbucket/maximal/issues/567)) ([bf1f77a](https://github.com/stuffbucket/maximal/commit/bf1f77a23ffceee3c8e653dc3a35386c1742a705))
* **linux:** Debian and Ubuntu packages with a signed apt repository at mxml.sh/apt ([#547](https://github.com/stuffbucket/maximal/issues/547)) ([f9b4da7](https://github.com/stuffbucket/maximal/commit/f9b4da7f92f4c55adcfef9e837ec13e5a5188af4))
* **mcp:** run MCP servers on Windows inside a kill-on-close Job Object ([#563](https://github.com/stuffbucket/maximal/issues/563)) ([c1e96c3](https://github.com/stuffbucket/maximal/commit/c1e96c3c07a2e619ef48432852fac35e9ee055bf))
* **mcp:** show Work IQ's sign-in state and run its EULA and sign-in steps from Settings ([#540](https://github.com/stuffbucket/maximal/issues/540)) ([f4fc5a8](https://github.com/stuffbucket/maximal/commit/f4fc5a8ca3fd9496d209b6b92c6ec40c360acaf7))
* **models:** resolve Claude Code auto tiers from the catalog ([25e8f87](https://github.com/stuffbucket/maximal/commit/25e8f879f5f30028e6581a8abbbd6df990303f3f))
* **settings:** choose Claude Code Auto models ([8432f54](https://github.com/stuffbucket/maximal/commit/8432f54f69e6595ab59cdc1a6f2a825d21fe76d8))
* **settings:** configure automatic model selection ([92adf55](https://github.com/stuffbucket/maximal/commit/92adf5550a1d017d654193d8a14a468d369cb25a))
* **settings:** configure Claude Code Auto models ([d1d9609](https://github.com/stuffbucket/maximal/commit/d1d9609b9ba7acb9df0b58628f9e81423ec23c43))
* **ui:** drop Re-scan; install cards notice the install themselves ([#535](https://github.com/stuffbucket/maximal/issues/535)) ([c6c8362](https://github.com/stuffbucket/maximal/commit/c6c83628d8b1bbacadfefbb66b1cd74baab98c8f))
* **update:** add a Check for updates action to the tray and Settings ([#554](https://github.com/stuffbucket/maximal/issues/554)) ([5339497](https://github.com/stuffbucket/maximal/commit/53394970b7b93084b29ba2106c38a1d8bddc21c4))
* **update:** install updates in place on Windows and macOS ([#541](https://github.com/stuffbucket/maximal/issues/541)) ([41fff6a](https://github.com/stuffbucket/maximal/commit/41fff6a83847f4c07d0e6f4049dad6fc0a927af1))
* **update:** show Update to X.Y.Z when an update exists; revalidate the manifest with ETags ([#537](https://github.com/stuffbucket/maximal/issues/537)) ([7fac2bd](https://github.com/stuffbucket/maximal/commit/7fac2bd0bc80b380a9ec63215cc9fcae487c24b0))


### Bug Fixes

* **build:** derive the sidecar's update channel from its release version ([#545](https://github.com/stuffbucket/maximal/issues/545)) ([decb212](https://github.com/stuffbucket/maximal/commit/decb2128b2de884c151eb911edbbd33f6b56afc1))
* **claude-code:** keep Auto model claims and external edits stable ([36a970d](https://github.com/stuffbucket/maximal/commit/36a970da9f7cbc86f4f90bb40348e185d4ef7c08))
* **claude-code:** preserve Auto model ownership transitions ([de4ec4e](https://github.com/stuffbucket/maximal/commit/de4ec4ef53afd27365e2cdcbc4343eb28090994b))
* **dashboard:** animate only newly observed traffic ([522ab35](https://github.com/stuffbucket/maximal/commit/522ab35344871d61f04b3c05f34162694ce41d7b))
* **dashboard:** give every live session trace its own gradient fill ([#566](https://github.com/stuffbucket/maximal/issues/566)) ([411f907](https://github.com/stuffbucket/maximal/commit/411f90798d5584c521ee13b975e09894ee928593))
* **dashboard:** give every section heading the same style and restore their icons ([#548](https://github.com/stuffbucket/maximal/issues/548)) ([bf1ac41](https://github.com/stuffbucket/maximal/commit/bf1ac4179a926886220339b725bc9baef605290c))
* **deps:** update storybook, vite and zod for their security advisories ([#561](https://github.com/stuffbucket/maximal/issues/561)) ([11156c3](https://github.com/stuffbucket/maximal/commit/11156c3f4fc503b06b4367e15302deb8ee617c55))
* **mcp-broker:** keep the stdio adapter connected across Maximal and broker restarts ([7901f9f](https://github.com/stuffbucket/maximal/commit/7901f9fe3942832fc7fe83ff0da011b5295096bb))
* **mcp-broker:** make room at the session limit by closing the least recently used idle session ([e2400a2](https://github.com/stuffbucket/maximal/commit/e2400a2dcac82f687418ef6ef5ec66a6c7df11b8))
* **mcp:** ask npm itself which registry and prefix the Work IQ install uses ([#555](https://github.com/stuffbucket/maximal/issues/555)) ([c08e40d](https://github.com/stuffbucket/maximal/commit/c08e40da2a89e21bcc182eeebd186a21967d280d))
* **mcp:** ask npm through cmd.exe on Windows ([#556](https://github.com/stuffbucket/maximal/issues/556)) ([4e06786](https://github.com/stuffbucket/maximal/commit/4e06786f5389d343a157c8da0d41d9494423f9a8))
* **mcp:** find Work IQ wherever npm or pnpm put it, and keep MCP off on Windows ([#539](https://github.com/stuffbucket/maximal/issues/539)) ([e301c33](https://github.com/stuffbucket/maximal/commit/e301c33a7d94792518f8349a8c060355a6c9aa17))
* **mcp:** keep Claude Code and Claude Desktop reliably connected to brokered MCP servers ([666462d](https://github.com/stuffbucket/maximal/commit/666462d8fffba233db86ad598e44104c86688502))
* **mcp:** keep Claude Code's MCP key in place after a failed add or a write-back ([171dd3c](https://github.com/stuffbucket/maximal/commit/171dd3c5ca6bfe66f664e5e15dc68ecfdfaa6bb4))
* **mcp:** keep Claude Desktop's MCP entries across Maximal shutdown ([4ccea53](https://github.com/stuffbucket/maximal/commit/4ccea531fd0ea49df4fa7f5fb8b948fc69135fc2))
* **mcp:** tell apart a missing adapter from the user's own entry, and say how apps pick up a change ([3987ec6](https://github.com/stuffbucket/maximal/commit/3987ec6654e28817f575a77aa66cf50a147bdb60))
* **mcp:** update client apps only once the broker serves ([e57925f](https://github.com/stuffbucket/maximal/commit/e57925f13e3a60bc7ff04a55f60fd26c63341cc1))
* **models:** preserve unavailable Auto overrides ([245f629](https://github.com/stuffbucket/maximal/commit/245f62936ec40aba4339997109e0b20e7736df14))
* **release:** align deb smoke with broker usage ([86e3085](https://github.com/stuffbucket/maximal/commit/86e3085798c92a0586a9dce832047a51a5e4bddb))
* **release:** align deb smoke with broker usage ([7b303fa](https://github.com/stuffbucket/maximal/commit/7b303fae61208a0359b5c85a9418e8858ea32a37))
* **release:** align smoke check with broker usage ([94aa619](https://github.com/stuffbucket/maximal/commit/94aa619b62b7b1c3beb0a1733c74f09d083b1e0e))
* **release:** align smoke check with broker usage ([22a0328](https://github.com/stuffbucket/maximal/commit/22a0328ea0cccb7dd6218e8c33969d6bd6e8728a))
* **release:** name both tags for changelogithub so two tags on one commit still release ([#544](https://github.com/stuffbucket/maximal/issues/544)) ([940a653](https://github.com/stuffbucket/maximal/commit/940a653a8b1709f4735a886ea8ce6c3366d3ed6f))
* **shell:** no white corners around the splash on Windows ([#564](https://github.com/stuffbucket/maximal/issues/564)) ([c1f9efb](https://github.com/stuffbucket/maximal/commit/c1f9efbec9a0c5d66b5e90201da686f9b1b9213a))
* **shell:** notify each update version once, across restarts ([#510](https://github.com/stuffbucket/maximal/issues/510)) ([e42fd6a](https://github.com/stuffbucket/maximal/commit/e42fd6ae6a36d9ed56a4403d1ad7087d611c28f3))
* **shell:** patch glib 0.18.5 for GHSA-wrw7-89jp-8q8g until Tauri moves to glib 0.20 ([a06bc80](https://github.com/stuffbucket/maximal/commit/a06bc805847d61440932fbca7ab3ae80fd2aecb4))
* **shell:** patch glib 0.18.5 for GHSA-wrw7-89jp-8q8g until Tauri moves to glib 0.20 ([3808fb3](https://github.com/stuffbucket/maximal/commit/3808fb3a44cebc5bd7b626f75cf4575a1999a99f))
* **site:** update astro to 7.x for its security advisories ([#560](https://github.com/stuffbucket/maximal/issues/560)) ([031de35](https://github.com/stuffbucket/maximal/commit/031de35a63a8c7aa18104bc373751f5c56c0ce78))
* **start:** listen on 127.0.0.1 unless HOST is set ([#550](https://github.com/stuffbucket/maximal/issues/550)) ([c0621ff](https://github.com/stuffbucket/maximal/commit/c0621ffc340fd5d82c10774df36f22effc30e95c))
* stop blocking the proxy on child processes ([#509](https://github.com/stuffbucket/maximal/issues/509)) ([9581c59](https://github.com/stuffbucket/maximal/commit/9581c59fa10e59bb228002d5a6d94e19008882b8))
* **storybook:** make storybook:check pass again and run it in CI ([#551](https://github.com/stuffbucket/maximal/issues/551)) ([a4f3074](https://github.com/stuffbucket/maximal/commit/a4f3074a99dea67dbcf560f52d935291fc93c68f))
* **windows:** keep install.ps1 from merging PATH entries ([#517](https://github.com/stuffbucket/maximal/issues/517)) ([2c6fb66](https://github.com/stuffbucket/maximal/commit/2c6fb6606cd877f6138003c66f0a5da45e55b84f))

## [0.4.48](https://github.com/stuffbucket/maximal/compare/v0.4.47...v0.4.48) (2026-10-27)


### Features

* **codex:** route Codex CLI and Desktop through maximal ([#519](https://github.com/stuffbucket/maximal/issues/519)) ([936d7c5](https://github.com/stuffbucket/maximal/commit/936d7c5d848e97a54acb87bf08e197a803c567a3))
* support opt-in gateway hint headers on /v1/messages ([#516](https://github.com/stuffbucket/maximal/issues/516)) ([fcc01e0](https://github.com/stuffbucket/maximal/commit/fcc01e0f554b9214d24deb03aa60bf096a01d3b6))
* unify settings and dashboard window with top tab bar and appearance dock controls ([#525](https://github.com/stuffbucket/maximal/issues/525)) ([785f0af](https://github.com/stuffbucket/maximal/commit/785f0afa8bf9938cabbeb56880ff7ac0c1fc818c))


### Bug Fixes

* **active-clients:** classify Claude Code, Desktop, and Cowork from the claude-cli user agent ([#508](https://github.com/stuffbucket/maximal/issues/508)) ([8b285b7](https://github.com/stuffbucket/maximal/commit/8b285b7be55851785601ac04eeab31afbdd417fe)), refs [#504](https://github.com/stuffbucket/maximal/issues/504)
* **claude-desktop:** never clobber a user's own 3P profile on enable or revert ([#506](https://github.com/stuffbucket/maximal/issues/506)) ([2de3d3a](https://github.com/stuffbucket/maximal/commit/2de3d3abbc6089ea2e5c8aa3f6d67ef3c06baedc))
* **claude-desktop:** use a real API key, follow the proxy port, reconcile on boot ([#507](https://github.com/stuffbucket/maximal/issues/507)) ([a38368f](https://github.com/stuffbucket/maximal/commit/a38368f805ee244898ed33d9d79346bd9f445f77))
* emit SSE keep-alive pings and strip content-block cache_control.scope ([#515](https://github.com/stuffbucket/maximal/issues/515)) ([e870174](https://github.com/stuffbucket/maximal/commit/e870174c88902f4fb738ef6baecc1688ea66d402))
* harden gateway review follow-ups across models, keepalive, hints, and tools ([#518](https://github.com/stuffbucket/maximal/issues/518)) ([9bdd507](https://github.com/stuffbucket/maximal/commit/9bdd507dc593b1e531f60b4e9559af002933504e))
* include gateway model discovery metadata on /v1/models ([#514](https://github.com/stuffbucket/maximal/issues/514)) ([8779f72](https://github.com/stuffbucket/maximal/commit/8779f72f285ed1bc748e9349422979c341e208d4))
* let the trailing-slash /usage-viewer/ redirect through enforced auth ([#524](https://github.com/stuffbucket/maximal/issues/524)) ([b9c1333](https://github.com/stuffbucket/maximal/commit/b9c133369d4031e55cc368e8633fba33613210d0))
* **messages:** return Anthropic-typed errors so Claude Code retries and auto-compacts ([#505](https://github.com/stuffbucket/maximal/issues/505)) ([3e9056c](https://github.com/stuffbucket/maximal/commit/3e9056cbd65965f0fb1375d8dd75d51645d963bd)), refs [#503](https://github.com/stuffbucket/maximal/issues/503)
* replace boundary hand-casts with zod and tighten gateway edge cases ([#520](https://github.com/stuffbucket/maximal/issues/520)) ([c436b53](https://github.com/stuffbucket/maximal/commit/c436b53bd48d70cf745227ee8de9408242f5e1f1))
* stop emitting trailing thinking block after text on stream finish ([#523](https://github.com/stuffbucket/maximal/issues/523)) ([e0af1fe](https://github.com/stuffbucket/maximal/commit/e0af1fe8d7e759e4f22770829ab904643eaabe81))
* tolerate schema-less server tools, count_tokens fields, and top-level tool_reference ([#513](https://github.com/stuffbucket/maximal/issues/513)) ([99734ae](https://github.com/stuffbucket/maximal/commit/99734ae0fa3da8c328938c6a33d0cd30cad703b6))

## [0.4.47](https://github.com/stuffbucket/maximal/compare/v0.4.46...v0.4.47) (2026-10-20)


### Features

* **mcp:** hold servers' requests for user input for Settings to answer ([#495](https://github.com/stuffbucket/maximal/issues/495)) ([d35f6d4](https://github.com/stuffbucket/maximal/commit/d35f6d4278468c2af15cfe77f3a2cc949393fdd4))
* **mcp:** route servers' requests for user input to the client or Maximal ([#494](https://github.com/stuffbucket/maximal/issues/494)) ([ec93139](https://github.com/stuffbucket/maximal/commit/ec93139c18bc43a577d48ac780ba1ffae7a562e6))
* **ui:** answer MCP servers' requests in Settings → Requests ([#498](https://github.com/stuffbucket/maximal/issues/498)) ([299aded](https://github.com/stuffbucket/maximal/commit/299adedbdfb0815ee5ae96d0d0097ff4ae50369e))


### Bug Fixes

* **mcp:** end the broker session when a stdio adapter stops ([#492](https://github.com/stuffbucket/maximal/issues/492)) ([cb4d4c6](https://github.com/stuffbucket/maximal/commit/cb4d4c65374d206ae40046c71ec8fa3e878f9d56))
* **mcp:** reclaim sessions whose adapter was killed, on Bun 1.4 ([#493](https://github.com/stuffbucket/maximal/issues/493)) ([202857b](https://github.com/stuffbucket/maximal/commit/202857bc96e0a4f8d4d40b4729b8f608239fff50))

## [0.4.46](https://github.com/stuffbucket/maximal/compare/v0.4.45...v0.4.46) (2026-10-17)


### Bug Fixes

* **ci:** stop the Windows smoke check failing on the broker's expected exit ([#489](https://github.com/stuffbucket/maximal/issues/489)) ([c0e14f8](https://github.com/stuffbucket/maximal/commit/c0e14f827f5e4528df47214bb64ca34125ca9ae9))

## [0.4.45](https://github.com/stuffbucket/maximal/compare/v0.4.44...v0.4.45) (2026-10-16)


### Features

* **mcp:** find, add, and remove MCP servers from Settings and the CLI ([#478](https://github.com/stuffbucket/maximal/issues/478)) ([adce18d](https://github.com/stuffbucket/maximal/commit/adce18d4f82571b3ad22dbec609ee3ae3bc27d47))
* **mcp:** isolated MCP broker with per-endpoint Claude Code/Desktop toggle ([#476](https://github.com/stuffbucket/maximal/issues/476)) ([5d13955](https://github.com/stuffbucket/maximal/commit/5d139559966989e05f756f0378073dd893f9e016))
* **mcp:** start new sessions on the newest server install without restarting the broker ([#479](https://github.com/stuffbucket/maximal/issues/479)) ([dc17062](https://github.com/stuffbucket/maximal/commit/dc17062a748f9ace6f4283aed9aa52948982404b))
* **mcp:** suggest installing Work IQ the way this machine installs tools ([#486](https://github.com/stuffbucket/maximal/issues/486)) ([4a46174](https://github.com/stuffbucket/maximal/commit/4a461745e9a44494c488dd6e69de9cbdeb526f2c))
* notify once when Maximal starts working ([#475](https://github.com/stuffbucket/maximal/issues/475)) ([43bd051](https://github.com/stuffbucket/maximal/commit/43bd0513d801d2a094c8aa52808e04e626665b93))
* **ui:** OS-following theme, shared problem callouts, live Dashboard rate ([#474](https://github.com/stuffbucket/maximal/issues/474)) ([f2a6064](https://github.com/stuffbucket/maximal/commit/f2a6064e55f49f1e1c5fa5d87a967c517fe207fd))


### Bug Fixes

* **build-ui:** rebuild on real changes only, and never leave the UI stale ([#481](https://github.com/stuffbucket/maximal/issues/481)) ([f028b5b](https://github.com/stuffbucket/maximal/commit/f028b5bbb76b76bbaf8c391f9a34a3c1dea1c4c6))
* **ci:** discover manifest PRs through REST API ([#471](https://github.com/stuffbucket/maximal/issues/471)) ([b1b82a4](https://github.com/stuffbucket/maximal/commit/b1b82a42a62bb817df90c64b7f9f9d9be3c7c25d))
* stop Maximal from owning shell profiles ([#488](https://github.com/stuffbucket/maximal/issues/488)) ([f18d780](https://github.com/stuffbucket/maximal/commit/f18d78066863da040e2f11b27b1fd45e0738d288))
* **ui:** serve the UI once it's built, without restarting the proxy ([#483](https://github.com/stuffbucket/maximal/issues/483)) ([eda06e1](https://github.com/stuffbucket/maximal/commit/eda06e16509a27ab38668f29df1908a1bdc0f810))
* **ui:** show quiet destructive buttons in red ([#484](https://github.com/stuffbucket/maximal/issues/484)) ([eaee6ea](https://github.com/stuffbucket/maximal/commit/eaee6ea03f66ffd3db6c3bd7638ea04f449b7683))
* **ui:** show the port Maximal actually listens on in Endpoint ([#485](https://github.com/stuffbucket/maximal/issues/485)) ([e291b9b](https://github.com/stuffbucket/maximal/commit/e291b9b183a8bfddfb82900ca041d16511cb7182))

## [0.4.44](https://github.com/stuffbucket/maximal/compare/v0.4.43...v0.4.44) (2026-09-21)


### Bug Fixes

* **ci:** repair release workflow setup ([#464](https://github.com/stuffbucket/maximal/issues/464)) ([1e79e16](https://github.com/stuffbucket/maximal/commit/1e79e16f52b7c6daf32ccf7acab587debba034cb))

## [0.4.43](https://github.com/stuffbucket/maximal/compare/v0.4.42...v0.4.43) (2026-09-20)


### Bug Fixes

* restore Claude Code tool compatibility ([acbcd60](https://github.com/stuffbucket/maximal/commit/acbcd601379eb07aaee80f361e42c70ff38d1c35))

## [0.4.42](https://github.com/stuffbucket/maximal/compare/v0.4.41...v0.4.42) (2026-09-19)


### Bug Fixes

* **claude-code:** stabilize API key helper ([7aa751b](https://github.com/stuffbucket/maximal/commit/7aa751bbc5d49bfbcba904a208cb7e79f0e2ab66))
* restore v0.4 Claude Code compatibility ([ee7ffe7](https://github.com/stuffbucket/maximal/commit/ee7ffe72b70b74e45d332f8d671e2c68acd72cd8))

## [0.4.41](https://github.com/stuffbucket/maximal/compare/v0.4.40...v0.4.41) (2026-07-10)


### Bug Fixes

* **ci:** push updates manifest as app-repoman to clear require-PR ruleset ([#296](https://github.com/stuffbucket/maximal/issues/296)) ([ec7822b](https://github.com/stuffbucket/maximal/commit/ec7822b82f0212e9250c6871c341c5aebc425f7c))
* **i18n:** use "Historique" for French log strings ([#301](https://github.com/stuffbucket/maximal/issues/301)) ([b6d57a0](https://github.com/stuffbucket/maximal/commit/b6d57a0c36da3e47ab901c2e865061bd875b7fe7)), closes [#299](https://github.com/stuffbucket/maximal/issues/299)
* **site:** redirect legacy /maximal/ path to the root ([#294](https://github.com/stuffbucket/maximal/issues/294)) ([c8c4f43](https://github.com/stuffbucket/maximal/commit/c8c4f4313ff12c3a5527262635e60888b33b48f9))
* **site:** serve mxml.sh at root, not the /maximal base path ([#290](https://github.com/stuffbucket/maximal/issues/290)) ([a562cc9](https://github.com/stuffbucket/maximal/commit/a562cc94c1842c7f79e5a6aec1e4589597763689))

## [0.4.40](https://github.com/stuffbucket/maximal/compare/v0.4.39...v0.4.40) (2026-07-08)


### Features

* **billing:** price usage from Copilot token_prices, demote is_premium to legacy fallback ([#259](https://github.com/stuffbucket/maximal/issues/259)) ([#265](https://github.com/stuffbucket/maximal/issues/265)) ([7bcdc70](https://github.com/stuffbucket/maximal/commit/7bcdc706c562b523e705b624f11300910db90ca4))
* **dashboard:** add per-model + total cost column from total_nano_aiu ([#259](https://github.com/stuffbucket/maximal/issues/259)) ([#264](https://github.com/stuffbucket/maximal/issues/264)) ([7c69a9b](https://github.com/stuffbucket/maximal/commit/7c69a9b3e35301e27878a158fc0ab6df6860aed9))
* **dev:** add build-readiness verification (verify:build) + checklist ([#256](https://github.com/stuffbucket/maximal/issues/256)) ([8a3450e](https://github.com/stuffbucket/maximal/commit/8a3450e1840b2fb7f0fec6c736f3036081d2570c))
* **dev:** add dispersion stats + interleaved A/B significance to baseline harness ([#255](https://github.com/stuffbucket/maximal/issues/255)) ([e3fffce](https://github.com/stuffbucket/maximal/commit/e3fffce8038ad6817d0e09d718bdc95a8247fe6f))
* **dev:** add reusable baseline measurement harness for cost/warmup/caching ([#253](https://github.com/stuffbucket/maximal/issues/253)) ([6be5c2a](https://github.com/stuffbucket/maximal/commit/6be5c2a760445f349eaa09d4656eac8de14fbe36))
* **i18n:** add zh, fr, de, ru, ja, it, pt locales ([#285](https://github.com/stuffbucket/maximal/issues/285)) ([4b82922](https://github.com/stuffbucket/maximal/commit/4b82922afc2c02a601d2772d4ec5764360f8a4aa))
* **i18n:** full multi-locale catalog (es, en-GB, es-MX/es-ES) across settings + dashboard ([#282](https://github.com/stuffbucket/maximal/issues/282)) ([e579acb](https://github.com/stuffbucket/maximal/commit/e579acbcf079ec9accde76d99e340e08568f80a5))
* **i18n:** localize OS-conditional UI terminology via an ICU MessageFormat catalog ([#279](https://github.com/stuffbucket/maximal/issues/279)) ([a69be20](https://github.com/stuffbucket/maximal/commit/a69be20c02f7ecf93f099b42fd7173e9024b4fab))
* **i18n:** localize the native shell chrome to the picker locale ([#284](https://github.com/stuffbucket/maximal/issues/284)) ([0abc953](https://github.com/stuffbucket/maximal/commit/0abc953730e19b958c8edd9543622a7f4859d43a))
* **responses:** enable opt-in prompt_cache_retention with safe fallback ([#252](https://github.com/stuffbucket/maximal/issues/252)) ([55d1736](https://github.com/stuffbucket/maximal/commit/55d1736035884001709e7ffdbb14a995e34cbdf9))
* **setup:** add opt-in --deep-smoke for an end-to-end completion check ([#250](https://github.com/stuffbucket/maximal/issues/250)) ([7856b66](https://github.com/stuffbucket/maximal/commit/7856b665f2fa7116e8502bd8052d12af605f9b04)), closes [#227](https://github.com/stuffbucket/maximal/issues/227)
* **shell-ui:** vendor Commissioner + Fraunces web fonts locally (offline/CSP) ([#268](https://github.com/stuffbucket/maximal/issues/268)) ([d1a56df](https://github.com/stuffbucket/maximal/commit/d1a56df30f73802f73cbf5c46761827aa0eb63e7))
* **site:** extend updates manifest to schema 2 with per-channel downloads ([#267](https://github.com/stuffbucket/maximal/issues/267)) ([a21e17e](https://github.com/stuffbucket/maximal/commit/a21e17e0d5989aa263541f4ff1137ebc27ba418f)), closes [#218](https://github.com/stuffbucket/maximal/issues/218) [#219](https://github.com/stuffbucket/maximal/issues/219)
* **site:** hydrate download links + version from manifest at runtime ([#221](https://github.com/stuffbucket/maximal/issues/221)) ([#273](https://github.com/stuffbucket/maximal/issues/273)) ([1bdac36](https://github.com/stuffbucket/maximal/commit/1bdac36fe82031e9cf0113dc0ded631c223b0176)), closes [#218](https://github.com/stuffbucket/maximal/issues/218)


### Bug Fixes

* **apps:** consolidate atomic-JSON writes behind one shared helper ([#245](https://github.com/stuffbucket/maximal/issues/245)) ([d3401d4](https://github.com/stuffbucket/maximal/commit/d3401d4d5a3655ac8d4a4a92ab8162d52aee1f69)), closes [#231](https://github.com/stuffbucket/maximal/issues/231)
* **pages:** prevent duplicate github-pages artifacts on deploy re-run ([#239](https://github.com/stuffbucket/maximal/issues/239)) ([#263](https://github.com/stuffbucket/maximal/issues/263)) ([108d1bb](https://github.com/stuffbucket/maximal/commit/108d1bbc3e9d0aaf300f45f6b2bf5b1bfefc087a))
* **security:** remove /token route that leaked the raw Copilot token ([#240](https://github.com/stuffbucket/maximal/issues/240)) ([43655f9](https://github.com/stuffbucket/maximal/commit/43655f981e0f1376eb020760943c6bd352a8f43d)), closes [#230](https://github.com/stuffbucket/maximal/issues/230)
* **web-tools:** sum usage across agent turns and add keepalive pings ([#246](https://github.com/stuffbucket/maximal/issues/246)) ([7826578](https://github.com/stuffbucket/maximal/commit/78265785bf229e8cfac419d0f25285037c513fb8))
* **web-tools:** sum usage across turns in non-streaming agent path ([#260](https://github.com/stuffbucket/maximal/issues/260)) ([#261](https://github.com/stuffbucket/maximal/issues/261)) ([3f0e6d4](https://github.com/stuffbucket/maximal/commit/3f0e6d44b18ab102a18b4519db387f84e46d48c9))


### Performance Improvements

* **warmup:** short-circuit Claude Code warmup requests locally instead of round-tripping ([#258](https://github.com/stuffbucket/maximal/issues/258)) ([#262](https://github.com/stuffbucket/maximal/issues/262)) ([8d3ee4d](https://github.com/stuffbucket/maximal/commit/8d3ee4d0da288046e575ae7bfa01463bf7b23d79))

## [0.4.39](https://github.com/stuffbucket/maximal/compare/v0.4.38...v0.4.39) (2026-07-03)


### Features

* **server:** stamp x-maximal-version response header on all responses ([#213](https://github.com/stuffbucket/maximal/issues/213)) ([d45bd8e](https://github.com/stuffbucket/maximal/commit/d45bd8e63c99e74e93baccc351808e5f20ea2e25))
* **web-tools:** no-key web_search via Copilot /responses, DuckDuckGo fallback ([#205](https://github.com/stuffbucket/maximal/issues/205)) ([6cbdb36](https://github.com/stuffbucket/maximal/commit/6cbdb36a8bcd96bc015d9ad3999f84ea6f828aa3)), closes [#204](https://github.com/stuffbucket/maximal/issues/204)


### Bug Fixes

* **claude-desktop:** restore MCP/extension keys, fix Artifacts preview ([#203](https://github.com/stuffbucket/maximal/issues/203)) ([4037fe4](https://github.com/stuffbucket/maximal/commit/4037fe427cacf164ff015a0f51ba3470e5ed5cdd)), closes [#188](https://github.com/stuffbucket/maximal/issues/188)
* **thinking:** honor client extended-thinking display and disable on Copilot-served Claude ([#211](https://github.com/stuffbucket/maximal/issues/211)) ([e5510a5](https://github.com/stuffbucket/maximal/commit/e5510a5612236342c8ccd7824e3196439945e022))
* **web-tools:** align web_fetch domain matching with spec-correct web_search matcher ([#209](https://github.com/stuffbucket/maximal/issues/209)) ([0cccb40](https://github.com/stuffbucket/maximal/commit/0cccb40453011960f91c9651c8434cde94e0ce78))

## [0.4.38](https://github.com/stuffbucket/maximal/compare/v0.4.37...v0.4.38) (2026-07-03)


### Bug Fixes

* **auth:** tear down Copilot refresh loop cleanly on abort ([#197](https://github.com/stuffbucket/maximal/issues/197)) ([18ca76e](https://github.com/stuffbucket/maximal/commit/18ca76e1009d254e449a1e58110bca84f2afc0c3))
* **ci:** stop CodeQL Reconcile crashing on alert re-open ([#195](https://github.com/stuffbucket/maximal/issues/195)) ([68620c2](https://github.com/stuffbucket/maximal/commit/68620c2b34dbea5af2f2220eab1c749dea4ab18c))
* **errors:** make model_not_supported advice client-neutral ([#201](https://github.com/stuffbucket/maximal/issues/201)) ([be26b58](https://github.com/stuffbucket/maximal/commit/be26b580b8b5c7a3622687f5a588cee21b8f50fd))
* **messages:** default Claude Code haiku tier to a tool-competent model ([#191](https://github.com/stuffbucket/maximal/issues/191)) ([6df203c](https://github.com/stuffbucket/maximal/commit/6df203c5f6755c6ca1c493442ad526ff16912af3))

## [0.4.37](https://github.com/stuffbucket/maximal/compare/v0.4.36...v0.4.37) (2026-06-30)


### Features

* **apps:** registry-driven app integrations, generic apiKeyHelper, UI harness ([#189](https://github.com/stuffbucket/maximal/issues/189)) ([f714537](https://github.com/stuffbucket/maximal/commit/f714537a6fb39e21b89b03ee1dad71fadf68c739))

## [0.4.36](https://github.com/stuffbucket/maximal/compare/v0.4.35...v0.4.36) (2026-06-25)


### Bug Fixes

* **site:** Windows installer pickup + light-mode god-rays + stale-cache bypass ([#182](https://github.com/stuffbucket/maximal/issues/182)) ([2829bfc](https://github.com/stuffbucket/maximal/commit/2829bfc9301f47e2ad7cd0df1253fed0616c85ae))
* **update:** dev build of current release no longer self-reports an upgrade ([#186](https://github.com/stuffbucket/maximal/issues/186)) ([389d081](https://github.com/stuffbucket/maximal/commit/389d08127b5a9d40dfb33cfeb7f44a7259fb7eb0))

## [0.4.35](https://github.com/stuffbucket/maximal/compare/v0.4.34...v0.4.35) (2026-06-24)


### Features

* **shell:** warn to restart Claude Code when disabling routing on Windows ([c881305](https://github.com/stuffbucket/maximal/commit/c881305e69dd2af6b6e4dd76ae69f357b01acb20))
* Windows tray parity + god-rays site redesign (v0.4.35) ([1164d79](https://github.com/stuffbucket/maximal/commit/1164d7989a64d24af24814624824e6ae8bdb868e))
* Windows tray parity + god-rays site redesign (v0.4.35) ([#181](https://github.com/stuffbucket/maximal/issues/181)) ([1164d79](https://github.com/stuffbucket/maximal/commit/1164d7989a64d24af24814624824e6ae8bdb868e))


### Bug Fixes

* **auth:** prime models cache after device-flow sign-in ([#177](https://github.com/stuffbucket/maximal/issues/177)) ([8259883](https://github.com/stuffbucket/maximal/commit/8259883fdb35520b398bac11595289598191b458))
* **shell:** show splash only once the webview has painted ([6fdb0fc](https://github.com/stuffbucket/maximal/commit/6fdb0fcb17d2202fb901852a1ed619a25702a094))
* **shell:** windows startup notification — system tray + down arrow ([ba14174](https://github.com/stuffbucket/maximal/commit/ba14174c5bbade3c5fbd60f5b79e4befd64e157e))
* **windows:** correct Claude Desktop 3P dir to %LOCALAPPDATA% + fix detection ([f010499](https://github.com/stuffbucket/maximal/commit/f0104990b4f9b81f3f9f6f36d40d3fd8ba6c797d))
* **windows:** detect MSIX/Store Claude Desktop install ([aba5850](https://github.com/stuffbucket/maximal/commit/aba5850cedc8054d5475598c406e6453cd8ce3f1))

## [0.4.34](https://github.com/stuffbucket/maximal/compare/v0.4.33...v0.4.34) (2026-06-24)


### Bug Fixes

* **windows:** slim CLI installers to binary-on-PATH; verify tray launcher ([#176](https://github.com/stuffbucket/maximal/issues/176)) ([db06e44](https://github.com/stuffbucket/maximal/commit/db06e445d1507321448e5c2f23a5c17341c2e05f))

## [0.4.33](https://github.com/stuffbucket/maximal/compare/v0.4.32...v0.4.33) (2026-06-24)


### Features

* **update:** add beta manifest channel ([5b4fb02](https://github.com/stuffbucket/maximal/commit/5b4fb028ebe243952347dfd0475ce214b461eb5c))
* **update:** drive the update channel from the build's MAXIMAL_CHANNEL ([#166](https://github.com/stuffbucket/maximal/issues/166)) ([ae0ca68](https://github.com/stuffbucket/maximal/commit/ae0ca687003c89f171aa03efc97e9e06d4140c3a))
* **windows:** functional parity with macOS — tray app, %APPDATA% paths, Claude discovery, fixed installers ([#172](https://github.com/stuffbucket/maximal/issues/172)) ([708568c](https://github.com/stuffbucket/maximal/commit/708568cba4a3911d00ac09fef73f3640eda3b392))


### Bug Fixes

* **dev:** self-heal the ui-embed stub so fresh worktrees pass the gates ([#161](https://github.com/stuffbucket/maximal/issues/161)) ([baff99e](https://github.com/stuffbucket/maximal/commit/baff99e29b01e3b05901f7a9b5220a880b07b402))
* **update:** compare prerelease versions ([45e63fc](https://github.com/stuffbucket/maximal/commit/45e63fc03329b5beb97977f64712ef4ae1bce41b))

## [0.4.32](https://github.com/stuffbucket/maximal/compare/v0.4.31...v0.4.32) (2026-06-22)


### Features

* detect new versions and surface an in-app upgrade prompt ([#157](https://github.com/stuffbucket/maximal/issues/157)) ([3cd63bb](https://github.com/stuffbucket/maximal/commit/3cd63bb51d1e5d3ec76292720a1eccb4c63f4460))
* **errors:** reframe opaque upstream errors with context + recovery ([#156](https://github.com/stuffbucket/maximal/issues/156)) ([5a03386](https://github.com/stuffbucket/maximal/commit/5a03386c9cb0e889d304a0512fe3d799910523da))
* **shell:** defer first-run Settings + show version on splash and Settings titlebar ([#154](https://github.com/stuffbucket/maximal/issues/154)) ([a9c8aae](https://github.com/stuffbucket/maximal/commit/a9c8aaec79f2b0f2444cd9508fa8fb37943e1fc2))


### Bug Fixes

* **claude-desktop:** wire Cowork 3P at the gateway via Claude-3p config library ([#159](https://github.com/stuffbucket/maximal/issues/159)) ([3a36604](https://github.com/stuffbucket/maximal/commit/3a366047221127ebba9ad34e677f446dd6e9beec))

## [0.4.31](https://github.com/stuffbucket/maximal/compare/v0.4.30...v0.4.31) (2026-06-22)


### Features

* **shell:** in-app uninstall button replacing copy-to-terminal ([#150](https://github.com/stuffbucket/maximal/issues/150)) ([57837e9](https://github.com/stuffbucket/maximal/commit/57837e94583950a1de8a37ea6a1b668202652190))


### Bug Fixes

* **ci:** auto-flip release PR label pending → tagged after tagging ([#152](https://github.com/stuffbucket/maximal/issues/152)) ([3ee9b8c](https://github.com/stuffbucket/maximal/commit/3ee9b8c622f8b628f8535fa2fd1554471b1667b2))

## [0.4.30](https://github.com/stuffbucket/maximal/compare/v0.4.29...v0.4.30) (2026-06-22)


### Bug Fixes

* **ci:** auto-dispatch release.yml for unpublished tagged releases ([#139](https://github.com/stuffbucket/maximal/issues/139)) ([40ab095](https://github.com/stuffbucket/maximal/commit/40ab095459b5fa9a82fc80f91ad52ee06b5fdc4c))
* **ci:** grant actions:write so release-please can dispatch release.yml ([#140](https://github.com/stuffbucket/maximal/issues/140)) ([d700c31](https://github.com/stuffbucket/maximal/commit/d700c313740c8cc6a959758fd9208256d015bde0))
* **ci:** pass required tag input when auto-dispatching release.yml ([#141](https://github.com/stuffbucket/maximal/issues/141)) ([0c41c78](https://github.com/stuffbucket/maximal/commit/0c41c7852c635b6ff8817cfcb5b977cc47fbca7c))
* **cli:** show 'maximal' instead of legacy 'copilot-api' in debug/setup output ([#3](https://github.com/stuffbucket/maximal/issues/3)) ([#145](https://github.com/stuffbucket/maximal/issues/145)) ([6dba335](https://github.com/stuffbucket/maximal/commit/6dba335333e9a1d1872be290b123526589f065fe))
* **messages:** strip unsupported top-level diagnostics field from inbound requests ([#127](https://github.com/stuffbucket/maximal/issues/127)) ([#143](https://github.com/stuffbucket/maximal/issues/143)) ([f301dc1](https://github.com/stuffbucket/maximal/commit/f301dc104ac32692ddf3e266a683a3c74dc6eb22))

## [0.4.29](https://github.com/stuffbucket/maximal/compare/v0.4.28...v0.4.29) (2026-06-18)


### Bug Fixes

* **release:** update stale lockfile and pin bun version in release.yml ([#137](https://github.com/stuffbucket/maximal/issues/137)) ([4bdc182](https://github.com/stuffbucket/maximal/commit/4bdc1824725fb79e6be8fabb72704d79090d0869))

## [0.4.28](https://github.com/stuffbucket/maximal/compare/v0.4.27...v0.4.28) (2026-06-18)


### Features

* **shell:** browser-window UI rewrite — account hero, update alerts, refresh feedback ([#135](https://github.com/stuffbucket/maximal/issues/135)) ([f861a72](https://github.com/stuffbucket/maximal/commit/f861a72e958477c4dc411bbdaf532ffaa4f7e30d))

## [0.4.27](https://github.com/stuffbucket/maximal/compare/v0.4.26...v0.4.27) (2026-06-18)


### Bug Fixes

* **auth:** retain credentials on upstream failure; tolerate sparse model catalog ([#133](https://github.com/stuffbucket/maximal/issues/133)) ([911de65](https://github.com/stuffbucket/maximal/commit/911de65b16ea65cc594d6613657aa9f5d3bc9279))

## [0.4.26](https://github.com/stuffbucket/maximal/compare/v0.4.25...v0.4.26) (2026-06-17)


### Features

* **cli:** symlink DMG CLI onto PATH + show launch path in diagnostics ([#129](https://github.com/stuffbucket/maximal/issues/129)) ([1e70756](https://github.com/stuffbucket/maximal/commit/1e7075695e619e88f459bb675cfc74019e1aac8b))
* **settings:** models section with capabilities + manual refresh ([#130](https://github.com/stuffbucket/maximal/issues/130)) ([1e70756](https://github.com/stuffbucket/maximal/commit/1e7075695e619e88f459bb675cfc74019e1aac8b))

## [0.4.25](https://github.com/stuffbucket/maximal/compare/v0.4.24...v0.4.25) (2026-06-16)


### Bug Fixes

* **auth:** show a readable message when Copilot token mint is rejected ([#124](https://github.com/stuffbucket/maximal/issues/124)) ([59ab92d](https://github.com/stuffbucket/maximal/commit/59ab92da643a19dfb5db5164a25bffe19290c680))
* **claude-desktop:** persist deploymentMode=3p and enable Cowork web search ([#128](https://github.com/stuffbucket/maximal/issues/128)) ([e0599a7](https://github.com/stuffbucket/maximal/commit/e0599a7d0f75870368b03bbc6b8f4975f63ccc47))
* **shell:** show known-account roster in the failed/device-code states ([#125](https://github.com/stuffbucket/maximal/issues/125)) ([abd4df2](https://github.com/stuffbucket/maximal/commit/abd4df2722e137b5d3f832192ab95e76fc87e882))

## [0.4.24](https://github.com/stuffbucket/maximal/compare/v0.4.23...v0.4.24) (2026-06-15)


### Features

* **auth:** /accounts routes — list, switch, remove (slice 3, PR 2/3) ([#116](https://github.com/stuffbucket/maximal/issues/116)) ([547b993](https://github.com/stuffbucket/maximal/commit/547b993cd0aa4ce7516edba25458320afeb4fbf0))
* **auth:** AuthStatus union, live SSE updates, and sign-in/window fixes (ADR-0006/0007) ([#121](https://github.com/stuffbucket/maximal/issues/121)) ([08de601](https://github.com/stuffbucket/maximal/commit/08de601601f5eb3a9f944b6687b756b47bb5e0ac))
* **auth:** detect the local gh CLI + its accounts (Phase 4) ([#107](https://github.com/stuffbucket/maximal/issues/107)) ([f25f6fa](https://github.com/stuffbucket/maximal/commit/f25f6fa7e05e49e06d603dca4213b50d533480e8))
* **auth:** multi-account registry store + migration (slice 3, PR 1/3) ([#115](https://github.com/stuffbucket/maximal/issues/115)) ([2862b3c](https://github.com/stuffbucket/maximal/commit/2862b3c23aa2b9fc4d8e75b936db4ff270d3026d))
* **auth:** reuse a GitHub CLI account to sign in (Phase 4) ([#108](https://github.com/stuffbucket/maximal/issues/108)) ([6bead6f](https://github.com/stuffbucket/maximal/commit/6bead6fba68123926ba16533c5969ab45822c15b))
* **shell:** ambient in-progress indicator (accent chase bar) ([#111](https://github.com/stuffbucket/maximal/issues/111)) ([dc0dcf0](https://github.com/stuffbucket/maximal/commit/dc0dcf0371ba417ecc1a9546f20f90307831d20c))
* **shell:** multi-account quick-switch UI (slice 3, PR 3/3) ([#117](https://github.com/stuffbucket/maximal/issues/117)) ([937818c](https://github.com/stuffbucket/maximal/commit/937818c34a9e4a75fa490d4a213129bfcd22bad1))
* **shell:** sign out by rebooting the sidecar, not editing it ([#106](https://github.com/stuffbucket/maximal/issues/106)) ([96341ae](https://github.com/stuffbucket/maximal/commit/96341aef686ed8fea85ad09849070ba961710281))


### Bug Fixes

* **auth:** allowlist the gh runner to read-only commands (isolation by construction) ([#112](https://github.com/stuffbucket/maximal/issues/112)) ([6294ff7](https://github.com/stuffbucket/maximal/commit/6294ff7a4eb1f3732db916ee56aa3c7fbe26527d))
* **auth:** gh-reuse — validate before reboot + refresh discovery on focus ([#113](https://github.com/stuffbucket/maximal/issues/113)) ([33ab9e7](https://github.com/stuffbucket/maximal/commit/33ab9e73804a3776e529a1bcceeb53c36a144ec9))
* **auth:** guard-timer every auth/token fetch (incl. the refresh self-loop) ([#110](https://github.com/stuffbucket/maximal/issues/110)) ([2c74667](https://github.com/stuffbucket/maximal/commit/2c74667f232e6e9478c08a9bb24424176b091370))
* **auth:** self-heal the Copilot host + clear the deprecation warning ([#101](https://github.com/stuffbucket/maximal/issues/101)) ([3ee2d7e](https://github.com/stuffbucket/maximal/commit/3ee2d7e6d1718c12f40dc9b6a04c8f5191767aae))
* **auth:** surface fatal Copilot rejection on device-code sign-in; add cancel + busy feedback ([#114](https://github.com/stuffbucket/maximal/issues/114)) ([0041f2e](https://github.com/stuffbucket/maximal/commit/0041f2e25d01c56b10132e9775f0eeff4b1dd879))
* **release:** poll for the builder's actual dmg name (Maximal.dmg) ([#98](https://github.com/stuffbucket/maximal/issues/98)) ([77bbf2e](https://github.com/stuffbucket/maximal/commit/77bbf2ebaac616d312a79e2441328578344cf93d))
* **release:** ship the macOS dmg under the versioned name pattern ([#100](https://github.com/stuffbucket/maximal/issues/100)) ([7de0cda](https://github.com/stuffbucket/maximal/commit/7de0cdaf67faae236fa33be12fef1322076e43ce))
* **shell:** DEV baseUrl must target the sidecar on :4141, not :4142 ([#119](https://github.com/stuffbucket/maximal/issues/119)) ([f699f28](https://github.com/stuffbucket/maximal/commit/f699f2824c3c25d792d2fb9c7f6e7e710d8bb90d))
* **shell:** poll for the reboot result after 'use a gh account' ([#109](https://github.com/stuffbucket/maximal/issues/109)) ([f96c852](https://github.com/stuffbucket/maximal/commit/f96c8521e2089645369cdf93a883cb84cb76f701))

## [0.4.23](https://github.com/stuffbucket/maximal/compare/v0.4.22...v0.4.23) (2026-06-09)


### Bug Fixes

* **release:** attach the macOS .dmg before publish (immutable-release safe) ([#96](https://github.com/stuffbucket/maximal/issues/96)) ([54f5e5d](https://github.com/stuffbucket/maximal/commit/54f5e5d0b5f01d8e5981d3e20778aee1a4842d16))

## [0.4.22](https://github.com/stuffbucket/maximal/compare/v0.4.21...v0.4.22) (2026-06-09)


### Bug Fixes

* **release:** onboard to the refreshed macos-builder (producer contract) ([#94](https://github.com/stuffbucket/maximal/issues/94)) ([8707d2a](https://github.com/stuffbucket/maximal/commit/8707d2a2cfe3663f50a503e49b3b0acff4bac3c7))

## [0.4.21](https://github.com/stuffbucket/maximal/compare/v0.4.20...v0.4.21) (2026-06-09)


### Bug Fixes

* **release:** stamp + verify the macOS bundle version (was shipping stale) ([#92](https://github.com/stuffbucket/maximal/issues/92)) ([2b36018](https://github.com/stuffbucket/maximal/commit/2b36018eae6c43f7e07eec6ed8fea68374f02bb2))

## [0.4.20](https://github.com/stuffbucket/maximal/compare/v0.4.19...v0.4.20) (2026-06-09)


### Features

* **release:** build signed macOS .dmg via private macos-builder ([#89](https://github.com/stuffbucket/maximal/issues/89)) ([041678c](https://github.com/stuffbucket/maximal/commit/041678ccb4690e283f768d95e89bbaa8c707a3d7))

## [0.4.19](https://github.com/stuffbucket/maximal/compare/v0.4.18...v0.4.19) (2026-06-09)


### Bug Fixes

* **settings:** make the Copilot error banner say what actually went wrong ([#87](https://github.com/stuffbucket/maximal/issues/87)) ([c6db3c8](https://github.com/stuffbucket/maximal/commit/c6db3c8253e7b14572fea93c1c02f9c40c2c23fd))

## [0.4.18](https://github.com/stuffbucket/maximal/compare/v0.4.17...v0.4.18) (2026-06-09)


### Features

* **shell:** notify when not signed in, with a click path to sign-in ([#85](https://github.com/stuffbucket/maximal/issues/85)) ([fa2663e](https://github.com/stuffbucket/maximal/commit/fa2663e489536315e3bdfa7eb005cd5621502ad0))

## [0.4.17](https://github.com/stuffbucket/maximal/compare/v0.4.16...v0.4.17) (2026-06-09)


### Bug Fixes

* **site:** authenticate release lookup + fail closed so downloads stay live ([#83](https://github.com/stuffbucket/maximal/issues/83)) ([e86be81](https://github.com/stuffbucket/maximal/commit/e86be81b02f0a1e558f6abc8b60b90eccb4260bd))

## [0.4.16](https://github.com/stuffbucket/maximal/compare/v0.4.15...v0.4.16) (2026-06-09)


### Features

* **shell:** live splash status + show the reason when startup fails ([#81](https://github.com/stuffbucket/maximal/issues/81)) ([a5f07f6](https://github.com/stuffbucket/maximal/commit/a5f07f66d996f869927b2d62b8aa3d70b70ce6c5))

## [0.4.15](https://github.com/stuffbucket/maximal/compare/v0.4.14...v0.4.15) (2026-06-08)


### Bug Fixes

* **shell:** evict stale port holder + surface a notification on failed start ([#79](https://github.com/stuffbucket/maximal/issues/79)) ([680c640](https://github.com/stuffbucket/maximal/commit/680c640c72c723d5bbc4550dee899c6b0e683a9f))

## [0.4.14](https://github.com/stuffbucket/maximal/compare/v0.4.13...v0.4.14) (2026-06-08)


### Bug Fixes

* **shell:** close the remaining startup recovery dead-ends ([#77](https://github.com/stuffbucket/maximal/issues/77)) ([7a9713d](https://github.com/stuffbucket/maximal/commit/7a9713d424403f0e413b9c56b6f1e1e32e7c3a5c))

## [0.4.13](https://github.com/stuffbucket/maximal/compare/v0.4.12...v0.4.13) (2026-06-08)


### Features

* Claude Code routing — lifecycle reconciler + Apps card rework ([#75](https://github.com/stuffbucket/maximal/issues/75)) ([58e1baa](https://github.com/stuffbucket/maximal/commit/58e1baae6b2cfeb603567a95b43e04a6af268bbc))
* **claude-code:** route via ~/.claude/settings.json instead of a PATH shim ([#74](https://github.com/stuffbucket/maximal/issues/74)) ([cf0f578](https://github.com/stuffbucket/maximal/commit/cf0f57809888b3f81c739b80374307c59a012c6a))
* **status:** add GET /status health endpoint + strip orphaned installer PATH block on uninstall ([#72](https://github.com/stuffbucket/maximal/issues/72)) ([9431730](https://github.com/stuffbucket/maximal/commit/9431730b4f334641c238b33e139ee9eec2e19b10))


### Bug Fixes

* **messages:** emit a terminal error event when an upstream stream drops ([#76](https://github.com/stuffbucket/maximal/issues/76)) ([1d7b0e1](https://github.com/stuffbucket/maximal/commit/1d7b0e1d9207e9b83de9fd2de728f7c18946e21e))

## [0.4.12](https://github.com/stuffbucket/maximal/compare/v0.4.11...v0.4.12) (2026-06-05)


### Bug Fixes

* **shim:** complete the Claude Code shim lifecycle (uninstall cleanup + macOS path bugs); drop max wrapper ([#67](https://github.com/stuffbucket/maximal/issues/67)) ([b465ea1](https://github.com/stuffbucket/maximal/commit/b465ea1ec03df2bc3959a7d9d5e9ef3834d0d038))

## [0.4.11](https://github.com/stuffbucket/maximal/compare/v0.4.10...v0.4.11) (2026-06-04)


### Features

* **apps:** Claude Code/Desktop integration panel + secure shim + log PII redaction ([#50](https://github.com/stuffbucket/maximal/issues/50)) ([a1abcee](https://github.com/stuffbucket/maximal/commit/a1abceedb555ee3b3bb1c07594ff48eecaa43015))

## [0.4.10](https://github.com/stuffbucket/maximal/compare/v0.4.8...v0.4.10) (2026-06-04)


### Bug Fixes

* **release-please:** accept REPOMAN_APP_ID from a variable or a secret ([#58](https://github.com/stuffbucket/maximal/issues/58)) ([bd11175](https://github.com/stuffbucket/maximal/commit/bd11175845cb37a27d399206a5a8e3d664e7e564))
