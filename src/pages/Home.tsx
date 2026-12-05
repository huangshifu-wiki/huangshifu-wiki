import { MoreBackLink } from '../components/SmartBackLink'
import { DefaultHome } from './home/DefaultHome'

const Home = ({ explore = false }: { explore?: boolean }) => (
  <>
    {explore && (
      <div className="home-container mobile-inset pt-3">
        <MoreBackLink />
      </div>
    )}
    <DefaultHome explore={explore} />
  </>
)

export default Home
