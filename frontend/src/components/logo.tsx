import Image from "next/image";

/**
 * Brand logo. Decorative by default: every caller wraps it in a link that
 * carries its own accessible name.
 */
export function Logo() {
  return (
    <span className="relative block h-16 w-[142px] shrink-0">
      <Image
        src="/logo.svg"
        alt=""
        fill
        priority
        sizes="142px"
        className="object-contain select-none"
      />
    </span>
  );
}
