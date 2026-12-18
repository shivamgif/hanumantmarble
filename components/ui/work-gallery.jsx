"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { useInView } from "@/lib/hooks/useInView";
import { useLanguage } from "@/contexts/LanguageContext";
import { getTranslation } from "@/lib/translations";
import { SectionHeading } from "./section-heading";

// Asymmetric mosaic — deliberately uneven so this band doesn't read as
// another equal-card grid like the sections below it.
const shots = [
  { src: "/gallery1.jpeg", span: "md:col-span-7", height: "h-[240px] md:h-[420px]" },
  { src: "/gallery2.jpeg", span: "md:col-span-5", height: "h-[240px] md:h-[420px]" },
  { src: "/gallery3.jpeg", span: "md:col-span-4", height: "h-[240px] md:h-[300px]" },
  { src: "/gallery4.jpeg", span: "md:col-span-4", height: "h-[240px] md:h-[300px]" },
  { src: "/gallery5.jpeg", span: "md:col-span-4", height: "h-[240px] md:h-[300px]" },
];

export function WorkGallery() {
  const { language } = useLanguage();
  const [gridRef, isGridInView] = useInView({ threshold: 0.1 });
  // Phones: the photo in front sits full size, its neighbours slightly back.
  const sectionRef = useRef(null);
  const [front, setFront] = useState(0);
  useEffect(() => {
    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (e.isIntersecting) setFront(Number(e.target.dataset.shot));
    }), { threshold: 0.6 });
    sectionRef.current?.querySelectorAll("[data-shot]").forEach((el) => io.observe(el));
    return () => io.disconnect();
  }, []);

  return (
    <section ref={sectionRef} id="work" className="relative bg-[#132136] py-16 sm:py-24 overflow-hidden">
      {/* Warm glow echoing the hero, so the two dark bands feel related */}
      <div
        className="absolute pointer-events-none"
        style={{
          top: "10%",
          right: -120,
          width: 460,
          height: 460,
          borderRadius: "50%",
          background: "rgba(224,122,0,0.12)",
          filter: "blur(120px)",
        }}
        aria-hidden="true"
      />

      <div className="container mx-auto px-4 relative z-10">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-6 mb-12">
          <SectionHeading
            align="left"
            tone="dark"
            title={language === "hi" ? "असली घर, असली फ़िनिश" : "Real homes, real finishes"}
            subtitle={
              language === "hi"
                ? "लखनऊ भर के हमारे शोरूम और प्रोजेक्ट्स की झलक।"
                : "A look inside our showrooms and the spaces we have helped build across Lucknow."
            }
          />

          <Link
            href="/about#gallery"
            className="inline-flex items-center gap-2 text-sm font-semibold text-white/80 hover:text-[#fbbf60] transition-colors whitespace-nowrap"
          >
            {language === "hi" ? "पूरी गैलरी देखें" : "See full gallery"}
            <ArrowRight className="h-4 w-4" />
          </Link>
        </div>

        {/* Phones: one swipeable row instead of five photos stacked a screen and a half tall. */}
        <div ref={gridRef} className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 scrollbar-none md:mx-0 md:grid md:grid-cols-12 md:gap-4 md:overflow-visible md:px-0">
          {shots.map((shot, index) => (
            <div
              key={shot.src}
              data-shot={index}
              className={cn(
                "group relative w-[82%] shrink-0 snap-start overflow-hidden rounded-xl fade-on-scroll md:w-auto",
                shot.span,
                shot.height,
                isGridInView && "in-view"
              )}
              style={{ transitionDelay: `${Math.min(index, 3) * 90}ms` }}
            >
              <div className={cn(
                "absolute inset-0 overflow-hidden rounded-xl transition-[transform,opacity] duration-250 ease-out motion-reduce:transition-none md:scale-100 md:opacity-100",
                front === index ? "scale-100" : "scale-[0.94] opacity-80"
              )}>
                <Image
                  src={shot.src}
                  alt={`Hanumant Marble project ${index + 1}`}
                  fill
                  sizes="(max-width: 768px) 82vw, 50vw"
                  className="object-cover transition-transform duration-500 group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/55 via-transparent to-transparent opacity-70 group-hover:opacity-40 transition-opacity duration-500" />
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
