import { HomeHero } from './home/workbench';
import { HomeCases } from './home/cases';
import './home/home.css';

export default function Home() {
  return (
    <div className="home-page">
      <HomeHero />
      <HomeCases />
    </div>
  );
}
