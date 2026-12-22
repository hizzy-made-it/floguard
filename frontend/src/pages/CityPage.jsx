import { Link, useParams, Navigate } from "react-router-dom";
import { motion } from "framer-motion";
import { MapPin, ArrowUpRight, Phone } from "lucide-react";
import { PageHero } from "../components/PageHero";
import { Reveal } from "../components/Reveal";
import { FlowPath } from "../components/FlowPath";
import { ServicesGrid } from "../components/ServicesGrid";
import { Testimonials } from "../components/Testimonials";
import { FinalCTA } from "../components/FinalCTA";
import { getCity, CITIES } from "../data/cities";
import { COMPANY, SYSTEM_EXPLANATION } from "../data/site";
import { Seo, organizationLd, faqPageLd, breadcrumbListLd, SITE } from "../components/Seo";
import { EASE, viewportOnce } from "../lib/animations";
import { StatsBar } from "../components/StatsBar";
import { renderInline } from "../lib/inlineMarkdown";

export default function CityPage() {
  const { slug } = useParams();
  const city = getCity(slug);

  if (!city) return <Navigate to="/areas" replace />;

  const others = CITIES.filter((c) => c.slug !== city.slug);
  const pageUrl = `${SITE}/areas/${city.slug}`;
  const pageTitle = `French Drain Installation in ${city.name}, FL | FloGuard`;
  const pageDescription = ({
    "daytona-beach": "Water pooling near your patio or foundation? Compare French drains, surface collection and sump pumps with a free Daytona Beach yard assessment.",
    sanford: "Get a free Sanford drainage assessment for a soggy yard or damp crawlspace. Find out whether your lot can drain by gravity or needs a sump pump.",
  })[city.slug] || `French drain, sump pump & yard drainage in ${city.name}, ${city.county}. Stop standing water and protect foundations from Florida’s high water table. Free on-site assessments.`;

  return (
    <>
      <Seo
        title={pageTitle}
        description={pageDescription}
        path={`/areas/${city.slug}`}
        image={city.image}
        jsonLd={{
          "@context": "https://schema.org",
          "@graph": [
            organizationLd,
            {
              "@type": "WebPage",
              "@id": `${pageUrl}#webpage`,
              url: pageUrl,
              name: pageTitle,
              description: pageDescription,
              isPartOf: { "@id": `${SITE}/#website` },
              about: { "@id": organizationLd["@id"] },
              breadcrumb: { "@id": `${pageUrl}#breadcrumb` },
            },
            {
              ...breadcrumbListLd([
                { name: "Home", path: "/" },
                { name: "Areas", path: "/areas" },
                { name: city.name, path: `/areas/${city.slug}` },
              ]),
              "@id": `${pageUrl}#breadcrumb`,
            },
            {
              "@type": "Service",
              name: `French Drain & Drainage in ${city.name}`,
              description: city.intro,
              provider: { "@id": organizationLd["@id"] },
              areaServed: { "@type": "City", name: city.name },
              url: pageUrl,
            },
            faqPageLd(city.faqs || []),
          ].filter(Boolean),
        }}
      />
      <PageHero
        overline={`${city.county} · Serving ${city.name}`}
        title={`French Drain & Drainage in ${city.name}, FL`}
        subtitle={city.intro}
        image={city.image}
        imageAlt={`French drain and yard drainage solutions for homes in ${city.name}, Florida`}
        primary={{ label: "Request a free assessment", to: "/contact" }}
        secondary={{ label: `Call ${COMPANY.phone}`, to: "/contact" }}
      />

      <StatsBar />

      {/* Local problems */}
      <section className="section bg-background">
        <div className="container-fg grid lg:grid-cols-12 gap-12">
          <div className="lg:col-span-5">
            <Reveal>
              <p className="overline mb-5">Local water challenges</p>
              <h2 className="font-display text-4xl sm:text-5xl tracking-tight text-brand-navy leading-tight">
                Why {city.name} homes flood.
              </h2>
              <p className="mt-6 text-lg text-brand-slate leading-relaxed">
                {city.servedFromHQ ? (
                  <>
                    Every property is different. These are the water problems we check for first on {city.name} lots —
                    served from our Port Orange base, with the same crew and standards.
                  </>
                ) : (
                  <>
                    Every property is different — but {city.name} homeowners keep calling us about the same water problems.
                    Here's what we solve most often in {city.county}.
                  </>
                )}
              </p>
              <a href={COMPANY.phoneHref} className="mt-8 inline-flex items-center gap-2 text-brand-navy font-bold link-underline">
                <Phone size={16} className="text-brand-orange" /> {COMPANY.phone}
              </a>
            </Reveal>
          </div>
          <div className="lg:col-span-7 space-y-3">
            {city.problems.map((p, i) => (
              <motion.div
                key={p}
                initial={{ opacity: 0, x: 30 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={viewportOnce}
                transition={{ duration: 0.6, ease: EASE, delay: i * 0.1 }}
                className="flex items-start gap-4 bg-white border border-border rounded-sm p-6 group"
              >
                <span className="font-display text-2xl text-brand-orange group-hover:text-brand-lime transition">0{i + 1}</span>
                <p className="text-[17px] text-brand-slate leading-relaxed">{p}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Local deep dive + system explanation */}
      <section className="section bg-secondary">
        <div className="container-fg">
          <div className="max-w-3xl mb-12">
            <Reveal>
              <p className="overline mb-5">The Proven Solution</p>
              <h2 className="font-display text-4xl sm:text-5xl tracking-tight text-brand-navy leading-tight">
                French drain + sump pump: the most effective protection for {city.name}.
              </h2>
            </Reveal>
          </div>
          {city.deepDive && (
            <Reveal className="max-w-3xl mb-10">
              <p className="text-lg text-brand-slate leading-relaxed">{renderInline(city.deepDive)}</p>
            </Reveal>
          )}
          <div className="grid md:grid-cols-2 gap-8 text-lg text-brand-slate">
            <Reveal>
              <p>{SYSTEM_EXPLANATION.benefits}</p>
            </Reveal>
            <Reveal delay={0.1}>
              <p>
                {SYSTEM_EXPLANATION.bottomLine}{" "}
                <Link to="/services/french-drains" className="text-brand-orange hover:underline">
                  French drains
                </Link>
                ,{" "}
                <Link to="/services/sump-pumps" className="text-brand-orange hover:underline">
                  sump pumps
                </Link>
                , and{" "}
                <Link to="/blog/french-drain-cost-central-florida-2026" className="text-brand-orange hover:underline">
                  2026 cost guide
                </Link>
                .
              </p>
            </Reveal>
          </div>
        </div>
      </section>

      {city.faqs?.length > 0 && (
        <section className="section bg-background">
          <div className="container-fg max-w-3xl">
            <h2 className="font-display text-3xl tracking-tight text-brand-navy mb-8">
              Drainage FAQs for {city.name}
            </h2>
            <div className="space-y-6">
              {city.faqs.map((f) => (
                <div key={f.q} className="border-b border-border pb-6">
                  <h3 className="font-display text-xl text-brand-navy">{f.q}</h3>
                  <p className="mt-2 text-brand-slate leading-relaxed">{renderInline(f.a)}</p>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* How it works */}
      <section className="section bg-brand-ink grain relative">
        <div className="container-fg relative z-10">
          <Reveal className="mb-14 max-w-2xl">
            <p className="overline mb-5">Our system in {city.name}</p>
            <h2 className="font-display text-4xl sm:text-5xl tracking-tight text-white leading-tight">
              French drain → sump pump → safe discharge.
            </h2>
          </Reveal>
          <FlowPath dark />
        </div>
      </section>

      {/* Services */}
      <section className="section bg-background">
        <div className="container-fg">
          <Reveal className="mb-14 max-w-2xl">
            <p className="overline mb-5">What we install in {city.name}</p>
            <h2 className="font-display text-4xl sm:text-5xl tracking-tight text-brand-navy leading-tight">
              Drainage solutions for your property.
            </h2>
          </Reveal>
          <ServicesGrid />
          <p className="mt-4 text-brand-slate">Learn exactly <Link to="/process" className="text-brand-orange hover:underline">how our process works</Link> for homes in {city.name}.</p>
        </div>
      </section>

      {/* Neighborhoods (only when we have real ones to list) */}
      {city.neighborhoods?.length > 0 && (
      <section className="section bg-secondary">
        <div className="container-fg">
          <Reveal className="mb-8">
            <p className="overline mb-5">Neighborhoods we serve</p>
            <h2 className="font-display text-3xl sm:text-4xl tracking-tight text-brand-navy leading-tight">
              Proudly protecting homes across {city.name}.
            </h2>
          </Reveal>
          <div className="flex flex-wrap gap-3">
            {city.neighborhoods.map((n) => (
              <span key={n} className="inline-flex items-center gap-2 bg-card border border-border rounded-full px-4 py-2 text-sm text-brand-slate">
                <MapPin size={14} className="text-brand-orange" /> {n}
              </span>
            ))}
          </div>
        </div>
      </section>
      )}

      <Testimonials />

      {/* Other cities */}
      <section className="section bg-background">
        <div className="container-fg">
          <h2 className="font-display text-3xl tracking-tight text-brand-navy mb-8">Other areas we serve</h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {others.map((c) => (
              <Link key={c.slug} to={`/areas/${c.slug}`} className="group flex items-center justify-between bg-card border border-border rounded-sm p-5 hover:border-brand-orange transition-colors">
                <span className="font-display text-lg text-brand-navy">{c.name}</span>
                <ArrowUpRight size={18} className="text-brand-slate group-hover:text-brand-orange transition-colors" />
              </Link>
            ))}
          </div>
        </div>
      </section>

      <FinalCTA />
    </>
  );
}
