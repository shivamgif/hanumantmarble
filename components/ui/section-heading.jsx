import { cn } from "@/lib/utils";

export function SectionHeading({ title, subtitle, align = "center", tone = "light", className }) {
  const dark = tone === "dark";
  return (
    <div className={cn("max-w-2xl", align === "center" && "mx-auto text-center", className)}>
      <h2 className={cn("text-4xl md:text-5xl mb-4", dark ? "text-white" : "text-foreground")}>{title}</h2>
      {subtitle && <p className={cn("leading-relaxed", dark ? "text-white/75" : "text-muted-foreground")}>{subtitle}</p>}
    </div>
  );
}
