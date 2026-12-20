import { MessagesSquare, PenTool, Code2, BadgeCheck, CloudUpload } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

export type Step = {
  icon: LucideIcon
  title: string
  desc: string
}

export const STEPS: Step[] = [
  { icon: MessagesSquare, title: '需求沟通', desc: '聊聊你的想法，我们帮你把它翻译成清晰的产品需求。' },
  { icon: PenTool, title: '方案设计', desc: '输出原型与 UI 设计稿，确认每一分钱的去向。' },
  { icon: Code2, title: '敏捷开发', desc: '小步快跑、阶段可见，随时能看到产品在长大。' },
  { icon: BadgeCheck, title: '测试验收', desc: '多轮测试打磨细节，交付一个拿得出手的成品。' },
  { icon: CloudUpload, title: '部署运维', desc: '上线部署 + 长期维护，产品上线不是终点。' },
]

export const FAQS = [
  {
    q: '怎么收费？大概什么价位？',
    a: '按项目报价，不搞按时计费的黑盒。需求聊清楚后，我们会拆分功能模块给出明细化报价单，签确认后再开工。小工具类项目通常千元级起步，完整应用根据复杂度评估，过程中绝无隐藏费用。',
  },
  {
    q: '一个项目大概要做多久？',
    a: '简单展示站 1~2 周，小程序 / Web 应用通常 3~6 周，复杂系统按里程碑分阶段交付。采用敏捷开发，每到一个节点你都能看到实际进度，不用干等。',
  },
  {
    q: '源码归谁？交付后我能自己维护吗？',
    a: '源码 100% 归你。交付包含完整源码、部署文档和必要的技术交接，你可以自由选择继续由我们维护，或者交给自己的团队。',
  },
  {
    q: '会签保密协议吗？',
    a: '可以。我们默认对客户项目信息保密，如有需要可以在合作前签署正式 NDA，你的创意和商业信息不会出现在任何公开场合。',
  },
  {
    q: '项目上线后出问题找谁？',
    a: '交付后有免费质保期，期内 Bug 免费修复。质保期后可以选择长期维护套餐——响应快、按年或按次付费，也可以随叫随到按需支持。',
  },
]
