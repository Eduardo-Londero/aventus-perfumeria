import { HeroSection } from "@/components/sections/HeroSection";
import { ServicesSection } from "@/components/sections/ServicesSection";
import { IndustrialSection } from "@/components/sections/IndustrialSection";
import { HowItWorksSection } from "@/components/sections/HowItWorksSection";
import { PortfolioSection } from "@/components/sections/PortfolioSection";
import { WhyChooseSection } from "@/components/sections/WhyChooseSection";
import { BudgetSection } from "@/components/sections/BudgetSection";
import { ContactSection } from "@/components/sections/ContactSection";

export default function HomePage() {
  return (
    <>
      <HeroSection />
      <ServicesSection />
      <IndustrialSection />
      <HowItWorksSection />
      <PortfolioSection />
      <WhyChooseSection />
      <BudgetSection />
      <ContactSection />
    </>
  );
}
