import { Button } from "@astryxdesign/core/Button";
import { DropdownMenu } from "@astryxdesign/core/DropdownMenu";
import { TopNav, TopNavItem } from "@astryxdesign/core/TopNav";
import { Menu } from "lucide-react";
import { logout } from "../account/actions";
import Brand from "../components/brand";
import styles from "./landing.module.css";

const links = [
  { href: "/#how-it-works", label: "How it works" },
  { href: "/#pact-ideas", label: "Pact ideas" },
  { href: "/#faq", label: "FAQ" },
];

type NavigationProps = {
  signedIn: boolean;
  signin: boolean;
  switchMode: string;
};

export default function Navigation({ signedIn, signin, switchMode }: NavigationProps) {
  return (
    <header className={styles.header}>
      <TopNav
        label="Main"
        className={styles.bar}
        heading={<Brand />}
        centerContent={
          !signedIn && (
            <div className={styles.links}>
              {links.map((link) => (
                <TopNavItem key={link.href} as="a" {...link} />
              ))}
            </div>
          )
        }
        endContent={
          signedIn ? (
            <form action={logout}>
              <Button type="submit" className={styles.signIn} label="Sign out" />
            </form>
          ) : (
            <>
              <Button
                className={styles.signIn}
                href={switchMode}
                label={signin ? "Sign up" : "Sign in"}
              />
              <div className={styles.mobile}>
                <DropdownMenu
                  button={{
                    variant: "ghost",
                    label: "Navigation menu",
                    isIconOnly: true,
                    icon: <Menu size={22} />,
                  }}
                  hasChevron={false}
                  presentation="popover"
                  items={links}
                />
              </div>
            </>
          )
        }
      />
    </header>
  );
}
