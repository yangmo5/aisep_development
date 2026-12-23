import { uuid, week, dateKey } from './business.mjs'
export * from './business.mjs'
export const names = {
  a: '林夏',
  b: '陈晨',
  c: '周宁',
  d: '苏晴',
  e: '许言',
  t: '王老师',
  x: '访客',
}
export const kinds = ['music', 'board', 'price']
export const title = (p, t) =>
  p.title ||
  {
    music: t('琴房预约系统', 'Piano room booking'),
    board: t('班级留言板', 'Class message board'),
    price: t('折扣计算器', 'Discount calculator'),
  }[p.kind] ||
  t('新项目', 'New project')
export const actors = (kind) =>
  kind === 'music'
    ? ['a', 'b', 'c', 'd', 'e', 't']
    : kind === 'board'
      ? ['a', 'b', 't', 'x']
      : ['a']
export const role = (kind, id, t) =>
  id === 't'
    ? kind === 'music'
      ? t('教务', 'Staff')
      : t('老师', 'Teacher')
    : id === 'x'
      ? t('班外人员', 'Outsider')
      : t('学生', 'Student')
export const defaults = {
  music: { hours: 2, daily: 1 },
  board: { review: true },
  price: { rate: 15 },
}
export function sampleData(kind) {
  const days = week().map(dateKey)
  if (kind === 'music')
    return [
      [0, 9, 11, 'b'],
      [0, 14, 16, 'd'],
      [0, 19, 21, 'e'],
      [1, 11, 13, 'a'],
      [1, 15, 17, 'c'],
      [1, 19, 20, 'b'],
      [2, 8, 10, 'd'],
      [2, 13, 15, 'e'],
      [2, 17, 19, 'b'],
      [3, 10, 12, 'c'],
      [3, 15, 17, 'a'],
      [3, 20, 22, 'd'],
      [4, 9, 11, 'e'],
      [4, 12, 14, 'b'],
      [4, 17, 19, 'd'],
      [5, 11, 13, 'd'],
      [5, 15, 17, 'e'],
      [5, 19, 21, 'c'],
      [6, 9, 11, 'a'],
      [6, 13, 15, 'c'],
      [6, 17, 19, 'b'],
    ].map(([day, start, end, owner]) => ({ id: uuid(), date: days[day], start, end, owner }))
  if (kind === 'board')
    return [
      ['b', '这周五的合奏排练，有人想一起练《卡农》吗？', false, 8],
      ['t', '周五下午三点在音乐教室开班会，记得带上自己的节目单。', true, 56],
      ['a', '图书馆二楼新到了几本和声学的书，感兴趣的同学可以去看看。', true, 168],
      ['b', '我把上次音乐会的照片整理好了，想要原图的同学课后来找我吧。', true, 1450],
    ].map(([owner, body, approved, ago]) => ({
      owner,
      body,
      approved,
      id: uuid(),
      when: Date.now() - ago * 60000,
    }))
  return []
}
export function create(kind = '', example = false) {
  const p = {
    id: uuid(),
    kind,
    actor: 'a',
    versions: [],
    turns: [],
    drafts: {},
    rows: [],
    rules: { ...defaults[kind] },
  }
  if (!example) return p
  p.rows = sampleData(kind)
  const story = sampleStory(kind, p.rules)
  for (const [text, reply, rules] of story) {
    p.versions.push({ ...rules })
    p.turns.push({ text, reply, v: p.versions.length, sample: true })
  }
  return p
}
export function sampleStory(kind, rules = defaults[kind]) {
  return (
    {
      music: [
        [
          '我想做一个琴房预约系统，让学生自己选时间，别让两个人约到一起。',
          [
            '我把日程排成了一张周历。点空白格就能预约，已经有人约的时段会自动锁定。',
            'I made a weekly calendar. Pick an empty slot to book it. Booked times are blocked automatically.',
          ],
          { daily: 2, hours: 1 },
        ],
        [
          '改成每人每天只能约一次，每次最多两小时。教务可以帮学生取消预约。',
          [
            '改好了。你可以先约一个时段，再把右上角的身份切到教务，试试代学生取消预约。',
            'It’s ready. Try booking a slot, then switch to staff to cancel it for a student.',
          ],
          rules,
        ],
      ],
      board: [
        [
          '我想做一个轻量的班级留言板。',
          [
            '老师和同学都能留言，也能删掉自己发的内容。',
            'Teachers and students can post and remove their own messages.',
          ],
          { review: false },
        ],
        [
          '留言要等老师审核后全班才能看到，作者本人可以先看到。',
          [
            '已加上审核。你可以发一条留言，再切到另一位同学，看看审核前后有什么变化。',
            'Review is on. Post a message and switch students to compare what they see before and after approval.',
          ],
          rules,
        ],
      ],
      price: [
        [
          '我想做个折扣计算器，默认打八五折，能看到省了多少钱。',
          [
            '输入原价和数量，就能看到折后总价和节省金额。折扣也可以临时调整。',
            'Enter a price and quantity to see the total and savings. You can also try another discount.',
          ],
          rules,
        ],
      ],
    }[kind] || []
  )
}
export function initial() {
  const projects = kinds.map((kind) => create(kind, true))
  return { projects, current: projects[0].id, en: false }
}
export const descriptions = (kind, r, t) =>
  kind === 'music'
    ? [
        [
          t('学生', 'Students'),
          t(
            `每天 ${r.daily} 次，单次最长 ${r.hours} 小时。`,
            `Up to ${r.daily} per day, ${r.hours} h each.`,
          ),
          t(
            '时段不能重叠，可取消自己的预约。',
            'No overlapping sessions. Can cancel their own bookings.',
          ),
        ],
        [
          t('教务', 'Staff'),
          t('查看全部排期，可代学生取消预约。', 'View the full schedule and cancel any booking.'),
          '',
        ],
      ]
    : kind === 'board'
      ? [
          [
            t('学生', 'Students'),
            r.review
              ? t(
                  '老师审核后全班可见，作者可先看。',
                  'Authors and teachers can see pending posts. Approval opens them to the class.',
                )
              : t('发布后全班立即可见。', 'Posts appear immediately.'),
            t('只能删除自己的留言。', 'Can remove their own posts.'),
          ],
          [
            t('老师', 'Teachers'),
            r.review === 'students'
              ? t(
                  '新发的留言直接公开，原有待审留言仍需审核。',
                  'New teacher posts appear immediately. Pending posts still need review.',
                )
              : r.review
                ? t('审核全班留言，包括自己的。', 'Review all posts, including their own.')
                : t('可发留言，查看全班留言。', 'Post and read class messages.'),
            '',
          ],
          [t('班外人员', 'Outsiders'), t('不能进入留言板。', 'No access to the board.'), ''],
        ]
      : [
          [
            t('使用者', 'User'),
            t(`默认优惠 ${r.rate}%，可手动修改。`, `Default discount is ${r.rate}%.`),
            r.threshold
              ? t(
                  `原价满 ${r.threshold} 元，折后再减 ${r.rebate} 元。`,
                  `Spend ¥${r.threshold} before discount and save an extra ¥${r.rebate}.`,
                )
              : t(
                  '输入单价和数量，查看应付金额与节省金额。',
                  'Enter a unit price and quantity for total and savings.',
                ),
          ],
        ]
export const inputKind = (text) =>
  /留言|论坛|message board|forum/i.test(text)
    ? 'board'
    : /琴房|排期|预约|piano|book(ing)?|schedule/i.test(text)
      ? 'music'
      : /折扣|折价|打折|discount/i.test(text)
        ? 'price'
        : ''
export function changes(kind, text) {
  const s = text.replace(
    /[一二两三四五六七八九]/g,
    (c) => '1223456789'['一二两三四五六七八九'.indexOf(c)],
  )
  if (kind === 'music') {
    const h = s.match(/(\d+)\s*(?:个?小时|h)/i),
      d = s.match(/(\d+)\s*(?:次|条|个时段|times?|bookings?)/i)
    if ((h && (+h[1] < 1 || +h[1] > 14)) || (d && (+d[1] < 1 || +d[1] > 14))) return {}
    return { ...(h && { hours: +h[1] }), ...(d && { daily: +d[1] }) }
  }
  if (kind === 'board') {
    if (
      /只审(?:核)?学生|(?:老师|教师).{0,14}(?:免审|不需要审|不用审|无需审|直接|立即)|teacher.{0,24}(?:skip|immediate|without review)/i.test(
        text,
      )
    )
      return { review: 'students' }
    if (
      /取消审核|不用审|不需要审|不要审|无需审|不审核|直接发|直接[可看]|立即|immediate|no review|disable review/i.test(
        text,
      )
    )
      return { review: false }
    if (/审核|审批|通过后|review|approv/i.test(text)) return { review: true }
  }
  if (kind === 'price') {
    const n = s.match(/(\d{1,3})\s*[%％]/),
      z = s.match(/(\d(?:\.\d|\d)?)\s*折/)
    const deal = s.match(/满\s*(\d+)\s*元?\s*(?:再)?减\s*(\d+)|spend\s*¥?(\d+).*?save\s*¥?(\d+)/i)
    const patch = {}
    if (n && +n[1] <= 100) patch.rate = +n[1]
    else if (z) patch.rate = Math.round(100 - Number(z[1]) * (Number(z[1]) < 10 ? 10 : 1))
    if (deal) {
      const threshold = +(deal[1] || deal[3]),
        rebate = +(deal[2] || deal[4])
      if (threshold > 0 && rebate > 0 && threshold <= 1000000 && rebate <= threshold)
        Object.assign(patch, { threshold, rebate })
    } else if (/取消满减|remove (?:extra )?discount/i.test(s))
      Object.assign(patch, { threshold: 0, rebate: 0 })
    return patch
  }
  return {}
}
export function questionSet(kind, t) {
  if (kind === 'music')
    return [
      {
        key: 'hours',
        title: t('一次最多可以约多久？', 'How long can a session last?'),
        options: [
          [
            2,
            t('最多 2 小时', 'Up to 2 hours'),
            t(
              '留出练习时间，也方便更多人轮流使用。',
              'Leave enough time for practice while sharing the room.',
            ),
          ],
          [1, t('最多 1 小时', 'Up to 1 hour')],
          [3, t('最多 3 小时', 'Up to 3 hours')],
        ],
      },
      {
        key: 'daily',
        title: t('每位学生每天能预约几次？', 'How many bookings per student per day?'),
        options: [
          [
            1,
            t('每天 1 次', 'Once a day'),
            t('让更多学生有机会约到空档。', 'Give more students a chance to book.'),
          ],
          [2, t('每天 2 次', 'Twice a day')],
        ],
      },
    ]
  if (kind === 'board')
    return [
      {
        key: 'review',
        title: t('什么时候让全班看到新留言？', 'When can the class see a new post?'),
        options: [
          [
            true,
            t('老师审核后', 'After teacher approval'),
            t(
              '老师可以先核对内容，作者能看到自己的待审留言。',
              'Teachers review messages first. Authors can see pending posts.',
            ),
          ],
          [false, t('发布后立即可见', 'Immediately')],
        ],
      },
    ]
  return [
    {
      key: 'rate',
      title: t('默认给多少优惠？', 'What discount should be prefilled?'),
      options: [
        [
          0,
          t('不预设优惠', 'No discount'),
          t('按原价开始，避免算错实际报价。', 'Start at list price to avoid unintended discounts.'),
        ],
        [10, t('优惠 10%', '10% off')],
        [15, t('优惠 15%', '15% off')],
      ],
    },
  ]
}
