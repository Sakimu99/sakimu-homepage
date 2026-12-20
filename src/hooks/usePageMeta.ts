import { useEffect } from 'react'
import { useLocation } from 'react-router'

const SITE_ORIGIN = 'https://sakimu.cn'

type Meta = { title: string; description?: string; robots?: string }

/** 每个页面设置自己的标题、描述、canonical/OG URL 与 robots 指令，离开时还原 */
export function usePageMeta({ title, description, robots }: Meta) {
  const { pathname } = useLocation()

  useEffect(() => {
    const prevTitle = document.title
    document.title = title

    let descMeta = document.querySelector('meta[name="description"]')
    const prevDesc = descMeta?.getAttribute('content') ?? null

    if (description) {
      if (!descMeta) {
        descMeta = document.createElement('meta')
        descMeta.setAttribute('name', 'description')
        document.head.appendChild(descMeta)
      }
      descMeta.setAttribute('content', description)
    }

    const ogTitleMeta = document.querySelector('meta[property="og:title"]')
    const prevOgTitle = ogTitleMeta?.getAttribute('content') ?? null
    if (ogTitleMeta) ogTitleMeta.setAttribute('content', title)

    const ogDescMeta = document.querySelector('meta[property="og:description"]')
    const prevOgDesc = ogDescMeta?.getAttribute('content') ?? null
    if (description && ogDescMeta) ogDescMeta.setAttribute('content', description)

    let robotsMeta = document.querySelector('meta[name="robots"]')
    const prevRobots = robotsMeta?.getAttribute('content') ?? null
    const createdRobots = Boolean(robots && !robotsMeta)

    if (robots) {
      if (!robotsMeta) {
        robotsMeta = document.createElement('meta')
        robotsMeta.setAttribute('name', 'robots')
        document.head.appendChild(robotsMeta)
      }
      robotsMeta.setAttribute('content', robots)
    }

    const isNoIndex = Boolean(robots && robots.toLowerCase().includes('noindex'))
    const normalizedPath = pathname === '/' ? '/' : pathname.replace(/\/+$/, '') || '/'
    const pageUrl = `${SITE_ORIGIN}${normalizedPath}`

    let canonicalLink = document.querySelector('link[rel="canonical"]')
    const prevCanonicalHref = canonicalLink?.getAttribute('href') ?? null
    let removedCanonical = false
    let createdCanonical = false

    if (isNoIndex) {
      if (canonicalLink) {
        canonicalLink.remove()
        removedCanonical = true
      }
    } else {
      if (!canonicalLink) {
        canonicalLink = document.createElement('link')
        canonicalLink.setAttribute('rel', 'canonical')
        document.head.appendChild(canonicalLink)
        createdCanonical = true
      }
      canonicalLink.setAttribute('href', pageUrl)
    }

    const ogUrlMeta = document.querySelector('meta[property="og:url"]')
    const prevOgUrl = ogUrlMeta?.getAttribute('content') ?? null
    if (ogUrlMeta && !isNoIndex) ogUrlMeta.setAttribute('content', pageUrl)

    return () => {
      document.title = prevTitle
      if (prevDesc !== null && descMeta) descMeta.setAttribute('content', prevDesc)
      if (prevOgTitle !== null && ogTitleMeta) ogTitleMeta.setAttribute('content', prevOgTitle)
      if (prevOgDesc !== null && ogDescMeta) ogDescMeta.setAttribute('content', prevOgDesc)
      if (robotsMeta) {
        if (prevRobots !== null) robotsMeta.setAttribute('content', prevRobots)
        else if (createdRobots) robotsMeta.remove()
      }
      if (removedCanonical && prevCanonicalHref !== null) {
        const restored = document.createElement('link')
        restored.setAttribute('rel', 'canonical')
        restored.setAttribute('href', prevCanonicalHref)
        document.head.appendChild(restored)
      } else if (createdCanonical && canonicalLink) {
        canonicalLink.remove()
      } else if (prevCanonicalHref !== null && canonicalLink) {
        canonicalLink.setAttribute('href', prevCanonicalHref)
      }
      if (prevOgUrl !== null && ogUrlMeta) ogUrlMeta.setAttribute('content', prevOgUrl)
    }
  }, [title, description, robots, pathname])
}
