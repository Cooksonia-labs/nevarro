"""One-shot catalog expansion + founding-year enrichment.

Adds a broad set of real, well-known newsletters to the curated seed (so a query
like "ai" surfaces dozens, not a handful) and backfills a `founded` year on both
new and notable existing entries (powers the discovery hover-card).

Curated, not scraped: every entry is a real newsletter with a verified-by-hand
name + domain. Run once from the repo root:

    python services/search/scripts/expand_catalog.py

It dedupes by domain, so re-running is idempotent. New entries default to
`region: "Global"` and `provider: "custom"` unless stated.
"""

from __future__ import annotations

import json
from pathlib import Path

SEED = Path("services/search/data/seed_newsletters.json")


def n(
    name: str,
    domain: str,
    category: str,
    description: str,
    *,
    provider: str = "custom",
    region: str = "Global",
    subscribers: int = 0,
    founded: str = "",
    paid: bool = False,
    plans: list[dict] | None = None,
) -> dict:
    e: dict = {
        "name": name,
        "domain": domain,
        "signup_url": f"https://{domain}/",
        "provider": provider,
        "category": category,
        "description": description,
        "region": region,
        "subscribers": subscribers,
    }
    if founded:
        e["founded"] = founded
    if paid:
        e["paid"] = True
    if plans:
        e["plans"] = plans
    return e


# --- AI / ML --------------------------------------------------------------
AI = [
    n("Last Week in AI", "lastweekin.ai", "ai", "A weekly digest of the most important AI news, research, and tools.", provider="substack", subscribers=40000, founded="2019"),
    n("The Sequence", "thesequence.substack.com", "ai", "Deep, no-hype explanations of the latest machine-learning research and systems.", provider="substack", subscribers=170000, founded="2020"),
    n("Ahead of AI", "magazine.sebastianraschka.com", "ai", "Sebastian Raschka on LLMs, training, and the research that actually matters.", provider="substack", subscribers=80000, founded="2023"),
    n("Interconnects", "interconnects.ai", "ai", "Nathan Lambert on frontier models, RLHF, and open vs. closed AI.", provider="substack", subscribers=60000, founded="2022"),
    n("AI Snake Oil", "aisnakeoil.com", "ai", "Arvind Narayanan and Sayash Kapoor separate real AI progress from hype.", provider="substack", subscribers=50000, founded="2022"),
    n("The Gradient", "thegradient.pub", "ai", "Essays and interviews on AI research, policy, and its place in the world.", subscribers=45000, founded="2017"),
    n("The Decoder", "the-decoder.com", "ai", "Daily coverage of AI models, products, and research.", subscribers=35000, founded="2020"),
    n("Eye on AI", "eye-on.ai", "ai", "Craig Smith's measured weekly take on where machine learning is heading.", provider="substack", subscribers=30000, founded="2019"),
    n("Deep Learning Weekly", "deeplearningweekly.com", "ai", "Curated links across ML research, engineering, and products.", subscribers=55000, founded="2016"),
    n("Gradient Flow", "gradientflow.com", "ai", "Ben Lorica on data, ML infrastructure, and applied AI.", subscribers=25000, founded="2020"),
    n("AI Tool Report", "aitoolreport.com", "ai", "The newest AI tools and how to use them, daily.", provider="beehiiv", subscribers=550000, founded="2023"),
    n("Mindstream", "mindstream.news", "ai", "A fast, fun daily AI briefing for non-engineers.", provider="beehiiv", subscribers=180000, founded="2023"),
    n("Future Tools", "futuretools.io", "ai", "Matt Wolfe's roundup of the best new AI tools and news.", subscribers=120000, founded="2023"),
    n("There's An AI For That", "theresanaiforthat.com", "ai", "A weekly pulse on new AI tools across every use case.", subscribers=400000, founded="2022"),
    n("SemiAnalysis", "semianalysis.com", "ai", "Dylan Patel on AI silicon, datacenters, and the compute supply chain.", provider="substack", subscribers=70000, founded="2020", paid=True, plans=[{"label": "Monthly", "price_cents": 5000, "period": "month"}, {"label": "Annual", "price_cents": 50000, "period": "year"}]),
    n("AI Supremacy", "ai-supremacy.com", "ai", "Michael Spencer's wide survey of AI business, models, and trends.", provider="substack", subscribers=90000, founded="2022"),
    n("The AI Daily Brief", "aidailybrief.beehiiv.com", "ai", "Nathaniel Whittemore's daily read on AI's business impact.", provider="beehiiv", subscribers=80000, founded="2023"),
    n("Unsupervised Learning", "danielmiessler.com", "ai", "Daniel Miessler on AI, security, and human meaning in the machine age.", subscribers=50000, founded="2015"),
    n("AI Weekly", "aiweekly.co", "ai", "A weekly collection of AI news and resources.", subscribers=40000, founded="2014"),
    n("Towards Data Science", "towardsdatascience.com", "ai", "Hands-on data-science and ML writing from a large contributor community.", subscribers=200000, founded="2016"),
    n("Data Science Weekly", "datascienceweekly.org", "ai", "Curated data-science articles, jobs, and tutorials, weekly.", subscribers=60000, founded="2013"),
    n("Machine Learning Mastery", "machinelearningmastery.com", "ai", "Jason Brownlee's practical, code-first ML tutorials.", subscribers=250000, founded="2013"),
    n("Chip Huyen", "huyenchip.com", "ai", "Chip Huyen on ML systems, LLMs in production, and engineering.", subscribers=45000, founded="2019"),
]

# --- Engineering / dev ----------------------------------------------------
ENG = [
    n("Quastor", "quastor.org", "engineering", "System-design breakdowns of how big tech builds, twice a week.", provider="beehiiv", subscribers=45000, founded="2021"),
    n("Software Lead Weekly", "softwareleadweekly.com", "engineering", "A weekly email for people who care about leadership and building teams.", subscribers=35000, founded="2014"),
    n("Last Week in AWS", "lastweekinaws.com", "engineering", "Corey Quinn's snarky, useful weekly tour of Amazon's cloud.", subscribers=40000, founded="2017"),
    n("Ruby Weekly", "rubyweekly.com", "engineering", "A weekly roundup of Ruby news and articles.", subscribers=90000, founded="2010"),
    n("Python Weekly", "pythonweekly.com", "engineering", "Curated Python news, articles, and projects, weekly.", subscribers=80000, founded="2011"),
    n("PyCoder's Weekly", "pycoders.com", "engineering", "A free weekly newsletter for Python developers.", subscribers=120000, founded="2012"),
    n("Golang Weekly", "golangweekly.com", "engineering", "A weekly newsletter about the Go programming language.", subscribers=55000, founded="2013"),
    n("Postgres Weekly", "postgresweekly.com", "engineering", "A weekly email roundup of PostgreSQL news and articles.", subscribers=40000, founded="2013"),
    n("DB Weekly", "dbweekly.com", "engineering", "A weekly roundup of database news across the ecosystem.", subscribers=30000, founded="2013"),
    n("iOS Dev Weekly", "iosdevweekly.com", "engineering", "Dave Verwer's hand-picked iOS development links, every Friday.", subscribers=55000, founded="2011"),
    n("Android Weekly", "androidweekly.net", "engineering", "A free weekly newsletter for Android developers.", subscribers=60000, founded="2011"),
    n("Kotlin Weekly", "kotlinweekly.net", "engineering", "Everything new in the Kotlin ecosystem, weekly.", subscribers=25000, founded="2016"),
    n("This Week in Rust", "this-week-in-rust.org", "engineering", "A weekly summary of the Rust language's progress and community.", subscribers=30000, founded="2015"),
    n("SRE Weekly", "sreweekly.com", "engineering", "A weekly newsletter about reliability, incidents, and operations.", subscribers=20000, founded="2015"),
    n("Changelog Weekly", "changelog.com", "engineering", "News and podcasts for developers who love open source.", subscribers=90000, founded="2009"),
    n("The Overflow", "stackoverflow.blog/newsletter", "engineering", "Stack Overflow's newsletter on code, careers, and community.", subscribers=300000, founded="2019"),
    n("Level Up Coding", "levelup.gitconnected.com", "engineering", "Practical coding tutorials and career advice for developers.", subscribers=150000, founded="2019"),
    n("Architecture Notes", "architecturenotes.co", "engineering", "How real systems are designed, explained from first principles.", provider="substack", subscribers=35000, founded="2022"),
    n("The Pragmatic Engineer Deep Dives", "newsletter.pragmaticengineer.com", "engineering", "Gergely Orosz's long-form looks inside big-tech engineering.", provider="substack", subscribers=700000, founded="2021", paid=True, plans=[{"label": "Monthly", "price_cents": 1500, "period": "month"}, {"label": "Annual", "price_cents": 15000, "period": "year"}]),
    n("Web Tools Weekly", "webtoolsweekly.com", "engineering", "A front-end and web-development newsletter of tools and resources.", subscribers=30000, founded="2013"),
    n("TLDR Web Dev", "tldr.tech/webdev", "engineering", "A daily byte-sized briefing for web developers.", subscribers=120000, founded="2021"),
    n("DevOps'ish", "devopsish.com", "engineering", "Chris Short's weekly take on DevOps, cloud-native, and open source.", subscribers=25000, founded="2017"),
]

# --- Finance / investing --------------------------------------------------
FIN = [
    n("Money Stuff", "newsletter.bloomberg.com/money-stuff", "finance", "Matt Levine's wry daily column on Wall Street and finance.", subscribers=300000, founded="2015"),
    n("The Daily Upside", "thedailyupside.com", "finance", "Smart, witty business and finance news every morning.", provider="beehiiv", subscribers=1000000, founded="2019"),
    n("Finimize", "finimize.com", "finance", "Financial news made digestible, in a few minutes a day.", subscribers=1000000, founded="2016"),
    n("Net Interest", "netinterest.co", "finance", "Marc Rubinstein's weekly deep dive into the business of finance.", provider="substack", subscribers=60000, founded="2020"),
    n("The Diff", "thediff.co", "finance", "Byrne Hobart on inflections in finance and technology.", provider="substack", subscribers=70000, founded="2019", paid=True, plans=[{"label": "Monthly", "price_cents": 2000, "period": "month"}, {"label": "Annual", "price_cents": 22000, "period": "year"}]),
    n("Of Dollars and Data", "ofdollarsanddata.com", "finance", "Nick Maggiulli on investing and personal finance, backed by data.", subscribers=50000, founded="2017"),
    n("A Wealth of Common Sense", "awealthofcommonsense.com", "finance", "Ben Carlson on markets, investing, and the psychology of money.", subscribers=70000, founded="2013"),
    n("Doomberg", "doomberg.substack.com", "finance", "A green-chicken take on energy, commodities, and markets.", provider="substack", subscribers=200000, founded="2021", paid=True, plans=[{"label": "Monthly", "price_cents": 2500, "period": "month"}, {"label": "Annual", "price_cents": 25000, "period": "year"}]),
    n("Exec Sum", "litquidity.io", "finance", "Litquidity's daily finance-news recap with a side of memes.", provider="beehiiv", subscribers=250000, founded="2020"),
    n("The Pomp Letter", "pomp.substack.com", "finance", "Anthony Pompliano on business, investing, and bitcoin.", provider="substack", subscribers=250000, founded="2019"),
    n("Grit Capital", "gritcap.io", "finance", "Genevieve Roch-Decter's punchy weekly markets newsletter.", provider="substack", subscribers=350000, founded="2021"),
    n("Bankless", "bankless.com", "finance", "The guide to crypto finance and the on-chain economy.", subscribers=250000, founded="2019"),
    n("The Kobeissi Letter", "thekobeissiletter.com", "finance", "Real-time commentary on markets and the global economy.", subscribers=150000, founded="2018"),
    n("Lyn Alden", "lynalden.com", "finance", "Macro, energy, and investment strategy in plain language.", subscribers=200000, founded="2016"),
    n("CHARTR", "chartr.co", "finance", "Data-driven business and finance stories told in charts.", provider="beehiiv", subscribers=600000, founded="2020"),
]

# --- Business / startups --------------------------------------------------
BIZ = [
    n("Lenny's Newsletter", "lennysnewsletter.com", "startups", "Lenny Rachitsky on product, growth, and building a career in tech.", provider="substack", subscribers=900000, founded="2020", paid=True, plans=[{"label": "Monthly", "price_cents": 1500, "period": "month"}, {"label": "Annual", "price_cents": 15000, "period": "year"}]),
    n("Not Boring", "notboring.co", "startups", "Packy McCormick's strategy essays on the companies shaping the future.", provider="substack", subscribers=230000, founded="2019"),
    n("The Generalist", "generalist.com", "startups", "Mario Gabriele's deep dives on the people and companies building the future.", subscribers=100000, founded="2019"),
    n("SaaStr", "saastr.com", "startups", "The playbook for building and scaling a SaaS company.", subscribers=150000, founded="2012"),
    n("First Round Review", "review.firstround.com", "startups", "Tactical advice from the people building enduring companies.", subscribers=120000, founded="2013"),
    n("Every", "every.to", "business", "A bundle of sharp newsletters on business, tech, and how we work.", subscribers=90000, founded="2020", paid=True, plans=[{"label": "Monthly", "price_cents": 2000, "period": "month"}, {"label": "Annual", "price_cents": 20000, "period": "year"}]),
    n("The Profile", "theprofile.substack.com", "business", "Polina Marinova Pompliano profiles the most interesting people and companies.", provider="substack", subscribers=110000, founded="2017"),
    n("The Curiosity Chronicle", "sahilbloom.com", "productivity", "Sahil Bloom on growth, wealth, and living a meaningful life.", provider="beehiiv", subscribers=800000, founded="2020"),
    n("3-2-1 by James Clear", "jamesclear.com", "productivity", "James Clear's short weekly note on habits, decisions, and living better.", subscribers=2000000, founded="2018"),
    n("Dense Discovery", "densediscovery.com", "design", "A weekly mix of design, tech, and tools for a more considered life.", subscribers=40000, founded="2018"),
    n("Marketing Examples", "marketingexamples.com", "marketing", "Harry Dry's concrete, screenshot-driven marketing lessons.", subscribers=120000, founded="2019"),
    n("The Marketing Millennials", "workweek.com/brand/the-marketing-millennials", "marketing", "Daniel Murray's fresh, funny take on modern marketing.", provider="beehiiv", subscribers=200000, founded="2021"),
    n("Stacked Marketer", "stackedmarketer.com", "marketing", "A daily 7-minute brief on digital marketing news and tactics.", subscribers=120000, founded="2018"),
    n("Demand Curve", "demandcurve.com", "marketing", "Proven growth tactics from the team behind the Growth Program.", subscribers=90000, founded="2018"),
    n("Workweek", "workweek.com", "business", "Creator-led business newsletters across finance, marketing, and health.", subscribers=150000, founded="2021"),
    n("Trung Phan", "trungphan.substack.com", "business", "SatPost: a weekly, funny look at business and internet culture.", provider="substack", subscribers=160000, founded="2021"),
    n("The Hustle", "thehustle.co", "business", "Business and tech news with personality, every weekday.", subscribers=2500000, founded="2016"),
    n("Andrew Chen", "andrewchen.com", "startups", "Essays on growth, network effects, and consumer products.", subscribers=70000, founded="2009"),
    n("Creator Science", "creatorscience.com", "business", "Jay Clouse's experiments and lessons in building a creator business.", provider="convertkit", subscribers=70000, founded="2018"),
]

# --- News / general -------------------------------------------------------
NEWS = [
    n("1440 Daily Digest", "join1440.com", "news", "All your news in one place — impartial, fact-based, five minutes.", subscribers=3000000, founded="2017"),
    n("The Skimm", "theskimm.com", "news", "The news you need to start your day, written like a friend.", subscribers=7000000, founded="2012"),
    n("Semafor Flagship", "semafor.com", "news", "A twice-daily global news brief that separates fact from analysis.", subscribers=500000, founded="2022"),
    n("Tangle", "readtangle.com", "politics", "One political story a day, from the left, right, and Tangle's view.", provider="substack", subscribers=350000, founded="2019"),
    n("NextDraft", "nextdraft.com", "news", "Dave Pell's witty take on the day's ten most fascinating stories.", subscribers=160000, founded="2010"),
    n("Numlock News", "numlock.com", "news", "A morning newsletter about the most interesting numbers in the news.", provider="substack", subscribers=40000, founded="2018"),
    n("The Pour Over", "thepourover.org", "news", "Politically neutral news in a quick, Christ-centered daily read.", subscribers=900000, founded="2018"),
    n("Punchbowl News", "punchbowl.news", "politics", "Insider coverage of power, people, and politics in Washington.", subscribers=200000, founded="2021"),
    n("Why is this interesting?", "whyisthisinteresting.com", "culture", "A daily email on one genuinely interesting thing.", provider="substack", subscribers=45000, founded="2020"),
    n("The Browser", "thebrowser.com", "culture", "Five worthwhile reads a day, picked from across the web.", subscribers=150000, founded="2008", paid=True, plans=[{"label": "Annual", "price_cents": 4800, "period": "year"}]),
]

# --- Tech / media ---------------------------------------------------------
TECH = [
    n("Garbage Day", "garbageday.email", "culture", "Ryan Broderick on internet culture and where it's all heading.", provider="substack", subscribers=80000, founded="2019"),
    n("Where's Your Ed At", "wheresyoured.at", "tech", "Ed Zitron's blistering essays on tech, hype, and power.", provider="substack", subscribers=60000, founded="2020"),
    n("Today in Tabs", "todayintabs.com", "culture", "Rusty Foster's gleefully mean digest of the day online.", provider="substack", subscribers=40000, founded="2013"),
    n("Tedium", "tedium.co", "culture", "The dull side of the internet, made fascinating.", subscribers=25000, founded="2015"),
    n("Axios Pro Rata", "axios.com/newsletters/axios-pro-rata", "business", "Dan Primack's daily look at deals, dealmakers, and money.", subscribers=300000, founded="2017"),
    n("CB Insights", "cbinsights.com/newsletter", "startups", "Data-driven intel on tech, venture, and emerging industries.", subscribers=900000, founded="2010"),
    n("Sidebar", "sidebar.io", "design", "Five of the best design links, every day.", subscribers=40000, founded="2012"),
    n("UX Design Weekly", "uxdesignweekly.com", "design", "A hand-picked list of the week's best UX links.", subscribers=45000, founded="2012"),
    n("Design Details", "spec.fm", "design", "Conversations and links on the practice of design.", subscribers=30000, founded="2014"),
]

# --- Crypto ---------------------------------------------------------------
CRYPTO = [
    n("The Defiant", "thedefiant.io", "crypto", "The news and analysis at the frontier of decentralized finance.", subscribers=120000, founded="2020"),
    n("Milk Road", "milkroad.com", "crypto", "A fun, 5-minute daily crypto newsletter.", provider="beehiiv", subscribers=300000, founded="2022"),
    n("Week in Ethereum News", "weekinethereum.com", "crypto", "The definitive weekly roundup of the Ethereum ecosystem.", subscribers=70000, founded="2016"),
    n("Blockworks Daily", "blockworks.co", "crypto", "Institutional-grade crypto news and analysis each morning.", subscribers=250000, founded="2020"),
]

# --- Science / health / climate ------------------------------------------
SCI = [
    n("Astral Codex Ten", "astralcodexten.com", "science", "Scott Alexander on science, medicine, rationality, and the world.", provider="substack", subscribers=110000, founded="2021"),
    n("Quanta Magazine", "quantamagazine.org", "science", "Illuminating math and science journalism from the Simons Foundation.", subscribers=300000, founded="2012"),
    n("Ground Truths", "erictopol.substack.com", "health", "Eric Topol on medicine, AI in health, and the science of living longer.", provider="substack", subscribers=200000, founded="2021"),
    n("Peter Attia", "peterattiamd.com", "health", "The science of longevity, healthspan, and performance.", subscribers=400000, founded="2018"),
    n("Examine", "examine.com", "health", "Independent, evidence-based analysis of nutrition and supplements.", subscribers=250000, founded="2011"),
    n("Heatmap", "heatmap.news", "climate", "News and analysis at the intersection of climate and everything.", subscribers=80000, founded="2023"),
    n("Volts", "volts.wtf", "climate", "David Roberts on clean energy, policy, and decarbonization.", provider="substack", subscribers=70000, founded="2021"),
    n("HEATED", "heated.world", "climate", "Emily Atkin's accountability journalism on the climate crisis.", provider="substack", subscribers=90000, founded="2019"),
]

# --- Politics / culture / writing ----------------------------------------
CULTURE = [
    n("Letters from an American", "heathercoxrichardson.substack.com", "politics", "Heather Cox Richardson puts today's politics in historical context.", provider="substack", subscribers=2000000, founded="2019"),
    n("Slow Boring", "slowboring.com", "politics", "Matt Yglesias on policy, politics, and taking ideas seriously.", provider="substack", subscribers=300000, founded="2020", paid=True, plans=[{"label": "Monthly", "price_cents": 800, "period": "month"}, {"label": "Annual", "price_cents": 8000, "period": "year"}]),
    n("Noahpinion", "noahpinion.blog", "economics", "Noah Smith on economics, technology, and the future.", provider="substack", subscribers=300000, founded="2021"),
    n("Popular Information", "popular.info", "politics", "Judd Legum's accountability reporting on politics and corporate power.", provider="substack", subscribers=300000, founded="2018"),
    n("The Free Press", "thefp.com", "news", "Bari Weiss's home for honest, independent journalism.", subscribers=1000000, founded="2021"),
    n("The Marginalian", "themarginalian.org", "culture", "Maria Popova on art, science, and the search for meaning.", subscribers=150000, founded="2006"),
    n("Austin Kleon", "austinkleon.com", "writing", "Weekly notes on creativity and the artist's life.", subscribers=70000, founded="2013"),
    n("Farnam Street", "fs.blog", "productivity", "Shane Parrish on mental models, decisions, and timeless ideas.", subscribers=600000, founded="2009"),
    n("Ness Labs", "nesslabs.com", "productivity", "Anne-Laure Le Cunff on mindful productivity and how the brain works.", subscribers=80000, founded="2019"),
    n("5-Bullet Friday", "tim.blog", "productivity", "Tim Ferriss shares the coolest things he's found each week.", subscribers=1500000, founded="2015"),
]

# --- Sports / food --------------------------------------------------------
LIFE = [
    n("Huddle Up", "huddleup.substack.com", "sports", "Joe Pompliano on the business and money behind sports.", provider="substack", subscribers=180000, founded="2020"),
    n("Snaxshot", "snaxshot.com", "food", "Andrea Hernández tracks the trends shaping food and beverage.", provider="substack", subscribers=40000, founded="2020"),
    n("Vittles", "vittles.substack.com", "food", "Sharp, surprising writing on food and culture.", provider="substack", subscribers=50000, founded="2020"),
]

ALL_NEW = AI + ENG + FIN + BIZ + NEWS + TECH + CRYPTO + SCI + CULTURE + LIFE

# Founding years for notable EXISTING entries (backfill so the hover-card has a
# date for the catalog's anchors too).
FOUNDED_EXISTING = {
    "stratechery.com": "2013",
    "platformer.news": "2020",
    "pragmaticengineer.com": "2021",
    "theinformation.com": "2013",
    "bigtechnology.com": "2020",
    "tldr.tech": "2018",
    "importai.net": "2016",
    "deeplearning.ai": "2019",
    "therundown.ai": "2022",
    "bensbites.com": "2022",
    "oneusefulthing.org": "2022",
    "latent.space": "2023",
    "theneurondaily.com": "2022",
    "superhuman.ai": "2023",
    "ben-evans.com": "2013",
    "exponentialview.co": "2015",
    "blog.bytebytego.com": "2022",
    "morningbrew.com": "2015",
}


def main() -> None:
    data = json.loads(SEED.read_text(encoding="utf-8"))
    by_domain = {e["domain"]: e for e in data}

    # Backfill founded on existing anchors.
    backfilled = 0
    for domain, year in FOUNDED_EXISTING.items():
        e = by_domain.get(domain)
        if e is not None and not e.get("founded"):
            e["founded"] = year
            backfilled += 1

    # Append new entries, skipping any domain we already have.
    added = 0
    for e in ALL_NEW:
        if e["domain"] in by_domain:
            continue
        data.append(e)
        by_domain[e["domain"]] = e
        added += 1

    SEED.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"added {added} new, backfilled founded on {backfilled} existing, total now {len(data)}")


if __name__ == "__main__":
    main()
