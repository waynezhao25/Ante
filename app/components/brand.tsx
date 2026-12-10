import Image from "next/image";
import logo from "../icon.png";

export default function Brand() {
  return (
    <a className="brand" href="/" aria-label="Ante home">
      <Image className="brand-mark" src={logo} alt="" width={36} height={36} />
      Ante
    </a>
  );
}
