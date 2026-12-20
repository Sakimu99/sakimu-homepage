import { useEffect } from 'react'

type Meta = { title: string; description?: string; robots?: string }

/** 每个页面设置自己的标题、描述与 robots 指令，离开时还原 */
export function usePageMeta({ title, description, robots }: Meta) {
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

    return () => {
      document.title = prevTitle
      if (prevDesc !== null && descMeta) descMeta.setAttribute('content', prevDesc)
      if (robotsMeta) {
        if (prevRobots !== null) robotsMeta.setAttribute('content', prevRobots)
        else if (createdRobots) robotsMeta.remove()
      }
    }
  }, [title, description, robots])
}
