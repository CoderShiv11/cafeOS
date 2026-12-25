"use client";

import { useState } from "react";
import { UtensilsCrossed } from "lucide-react";

interface FoodImageProps {
  src: string | null | undefined;
  alt: string;
  aspect?: "4/3" | "square" | "auto";
  className?: string;
  priority?: boolean;
}

export function FoodImage({
  src,
  alt,
  aspect = "4/3",
  className = "",
  priority = false,
}: FoodImageProps) {
  const [failed, setFailed] = useState(false);

  const aspectClass =
    aspect === "4/3"
      ? "aspect-[4/3]"
      : aspect === "square"
        ? "aspect-square"
        : "";

  if (!src || failed) {
    return (
      <div
        className={`flex items-center justify-center bg-[#f4efe6] text-[#9c8a78] ${aspectClass} ${className}`}
        role="img"
        aria-label={alt}
      >
        <UtensilsCrossed className="h-7 w-7 opacity-60" />
      </div>
    );
  }

  return (
    <div className={`overflow-hidden bg-[#f4efe6] ${aspectClass} ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={src}
        alt={alt}
        loading={priority ? "eager" : "lazy"}
        decoding="async"
        onError={() => setFailed(true)}
        className={
          aspect === "auto"
            ? "h-auto max-h-72 w-full object-contain object-center"
            : "h-full w-full object-cover object-center transition-transform duration-300 group-hover:scale-[1.03]"
        }
      />
    </div>
  );
}
