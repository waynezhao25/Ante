import Image from "next/image";

export default function Brand() {
  return (
    <a className="brand" href="/" aria-label="Ante home">
      <Image
        className="brand-mark"
        src="/brand/ante.svg"
        alt=""
        width={30}
        height={30}
        loading="eager"
      />
      Ante
    </a>
  );
}
