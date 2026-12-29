import { Link } from "@tanstack/react-router";
import type { AnchorHTMLAttributes, Ref } from "react";

type Props = AnchorHTMLAttributes<HTMLAnchorElement> & {
  href: string;
  ref?: Ref<HTMLAnchorElement>;
};

/** One link for every address: pages here change without a reload, the rest are plain links. */
export function SiteLink({ href, ...rest }: Props) {
  if (!href.startsWith("/")) return <a href={href} {...rest} />;
  const [to, hash] = href.split("#");
  return (
    <Link to={to as "/"} hash={hash} preload="intent" activeOptions={{ exact: true }} {...rest} />
  );
}
