# Principper for Fordeling af Værtsskaber
*Dette dokument beskriver de pædagogiske, matematiske og arbejdsmiljømæssige spilleregler for, hvordan systemet fordeler værtsskaber (skolevagter, rejser og arrangementer) mellem lærerne. Dokumentet fungerer også som en "prompt" for AI-udvikling.*

---

## 1. Fordelingens faser (Rækkefølgen)
For at sikre, at lærere med mange faste bindinger (rejser og fravær) ikke bliver snydt eller overbelastet, lægges puslespillet i en meget bestemt rækkefølge:
1. **Rejser og arrangementer først:** Disse faste klodser placeres, før der overhovedet kigges på almindelige skolevagter. 
2. **Låste skolevagter (🔒):** Vagter, som en planlægger bevidst har låst fast.
3. **Lige startprioritet for alle:** Algoritmen kigger på, hvor mange vagter hver enkelt lærer nu *mangler* at få dækket. Herfra starter alle på "0 % fremdrift", så deltidsansatte og rejselærere får skolevagter på lige fod med fuldtidsansatte.
4. **Bytte-optimering (Pudsning af planen):** Til sidst køres tusindvis af simulerede bytte-runder (swaps) for at fjerne klynger, udligne skævheder og opfylde ønsker.

## 2. Arbejdsbelastning og spredning (Afstandskrav)
Vi ønsker en jævn fordeling af vagter ud over hele semestret, så ingen brænder ud i bestemte måneder:
* **Individuel Ideal-afstand:** Algoritmen udregner en realistisk, personlig "ideal-afstand" mellem vagter for den enkelte lærer (fx 14 dage for deltidsansatte, 9 dage for fuldtidsansatte). Dette gøres ved at tælle lærerens reelle, ledige skoledage og dividere med antallet af manglende vagter.
* **Minimumspause:** Der må *aldrig* være under **5 dages** pause mellem to separate vagtperioder.
* **Foretrukken weekendfordeling:**
    * På en **almindelig weekend** (hvor der kun er 1 vært pr. dag) prioriteres det stærkt, at vagterne danner parrene **Fredag + Lørdag** eller **Lørdag + Søndag**. "Fredag + Søndag" som et splittet par til samme lærer straffes, så lørdagen ikke efterlades som en isoleret vagt til en anden.
    * På **temaweekender og weekendarrangementer** (hvor der kræves 2 eller flere værter) er den ideelle fordeling: Vært A på **Fredag + Lørdag**, Vært B på **Lørdag + Søndag**, og Vært C på **Fredag + Søndag**. Personen med "Fredag + Søndag" kan godt udgøres af to forskellige lærere, men det tilstræbes at være én person, så weekenden holdes til præcis 3 involverede lærere.
* **Tilstræbes maksimalt 2 dage pr. weekend:** Hvis muligt så må en weekend maksimalt bestå af 2 vagtdage (fre+lør, lør+søn eller fre+søn) for den samme lærer.
* **Ingen "klods op ad" hverdage:** En lærer må ikke få en hverdagsvagt klods op ad en weekendvagt (fx en søndagsvagt efterfulgt af en mandags- eller torsdagsvagt). De skal skilles ad for at sikre hvile - og dagsvagter tilstræbes ikke i samme uger som weekender.
* **Klynge-straf:** 3 separate vagtperioder inden for 14 dage straffes hårdt (tæller som en "tæt klynge").
* **Ingen sen opstart eller tidligt stop:** Lærere må højst vente 10 dage fra deres første ledige skoledag, før de får deres første vagt. Tilsvarende må de ikke slutte alle deres vagter uger før semestret slutter.

## 3. Normer, Deltid vs. Fuldtid og Lighed
* **Ligelig fordeling af byrder:** Antallet af dagsvagter, weekendvagter og fredage fordeles matematisk ud fra lærerens ansættelseskvote (fx 80 % vs. 100 %).
* **Tunge weekender ('a'):** Hvis en lærer uforholdsmæssigt ofte trækker de tunge aktivitetsweekender (markeret med 'a'), straffes dette i algoritmen, så 'a'-weekender fordeles mere jævnt over staben.
* **Rest-underskuddet:** Hvis matematikken ikke går helt op (hvis der er færre vagter i kalenderen end der er normpladser), skal algoritmen prioritere fuldtidsansatte, så de ender tættest muligt på 100 %. Deltidsansatte (under 100 %) skal så bære rest-underskuddet og tildeles lidt færre vagter.
* **Jævn slutbalance:** Det straffes hårdt, hvis én lærer lander på 100 % (i mål), mens en kollega stadig mangler 2 vagter. Opfyldelsesgraden skal fordeles så jævnt som overhovedet muligt.
* **Aldrig over norm**: Motoren må ikke lægge vagter, der bringer en lærer over deres definerede norm for totalen. Det tilstræbes også ikke at gå over antallet af dagsvagter og weekendvagter. Særlig må weekendvagterne ikke gå over.

## 4. Rejser og Bufferdage
* **Tæller som weekender/hverdage:** Både skolerejser og arrangementer (`event_host`) tæller direkte ind i lærerens normale weekend- og hverdagskvote. En weekend på rejse/arrangement koster 12 timer, en hverdag koster 7 timer.
* **Hvile-buffer:** Lærere får automatisk en hvile-buffer (standard 7 dage) før og efter en skolerejse. I denne bufferperiode forsøger algoritmen kraftigt at undgå at give dem almindelige skolevagter.

## 5. Personlige Ønsker ('o' og 'x')
* **'x' (Kan ikke):** Et absolut forbud. Algoritmen må under ingen omstændigheder placere en vagt her (medmindre planlæggeren tvinger det manuelt). Lærerens planningsnorm skaleres *ikke* ned pga. 'x'-dage, da den årlige norm udelukkende styres fra regnearket.
* **'o' (Vil gerne):** Belønnes med en markant bonus (især hvis læreren kun har ønsket få 'o'-dage i hele semestret). Når algoritmen først har tildelt en vagt på en ønsket 'o'-dag, bliver denne vagt "beskyttet" og må som udgangspunkt ikke byttes væk til en anden lærer i de senere optimeringsrunder. Ledelsesprincipper (fx spredning og maks. 2 dage pr. weekend) står dog altid over 'o'-ønsker.

---

### 🤖 Instruks til AI: Ændring af koden
*Når du præsenteres for dette dokument sammen med en anmodning om kodeændringer, skal du behandle ovenstående tekst som det absolutte "Source of Truth" for logikken i `planner.js` og `analyzer.js`.*

**Hvis jeg beder dig om at ændre reglerne, vil jeg ændre i teksten ovenfor. Du skal derefter:**
1. Læse ændringerne i principperne.
2. Identificere hvilke konstanter i `PLANNER_TUNING` objektet (i toppen af `planner.js`), der skal justeres (fx `maxShiftsPerWeekend`, `wishYesBonus`, `maxStartDelayDays`).
3. Opdatere point-straffene og logikken i `evaluateCandidate` og `fastPlanPenalty` for at afspejle de nye vægtninger og principper nøjagtigt.
4. Sikre at `PlanAnalyzer` i `analyzer.js` afspejler de samme grænser (fx 14-dages klynge, 3-dages weekend).