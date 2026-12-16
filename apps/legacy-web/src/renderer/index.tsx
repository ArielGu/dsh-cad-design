import { createRoot } from 'react-dom/client'
import { App } from './App'
import { webClient } from './platform/web'
import './styles.css'
createRoot(document.getElementById('root')!).render(<App client={webClient} />)
