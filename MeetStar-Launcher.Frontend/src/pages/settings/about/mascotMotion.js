import { bindMascotEvents } from './mascotEvents'
const split = 'M630 0V780L652 824V902L660 942V1254'
// 所有轮廓使用原始图集坐标。上沿和下沿沿外眼角到内眼角排列。
const eyes = [
  {
    patch: 'M235 304Q260 289 280 293Q305 292 327 317L323 340Q310 354 286 346L264 338L236 318Z',
    back: 'M241 298Q248 324 266 344L231 321V300Z',
    hair: 'M296 288Q305 304 320 307Q311 297 306 288',
    iris: 'M275 308C275 325 282 347 300 346C319 346 323 330 317 311Q295 305 275 308',
    edge: [258, 313, 278, 306, 307, 305, 324, 315],
    shut: [258, 328, 278, 348, 311, 343, 324, 329],
    lash: [268, 334],
    cap: [275, 311, 288, 307, 303, 308, 318, 313],
    center: 298,
  },
  {
    patch: 'M383 311Q386 287 435 282Q451 275 459 282L483 289L483 312L452 326L432 343L405 343Z',
    back: 'M464 278Q470 304 450 327L486 311V285Z',
    iris: 'M398 301C395 321 402 339 420 339C440 339 447 319 443 297Q421 295 398 301',
    edge: [459, 300, 438, 295, 405, 296, 385, 309],
    shut: [455, 321, 437, 342, 403, 338, 389, 324],
    lash: [451, 324],
    cap: [398, 304, 410, 298, 430, 297, 443, 300],
    center: 421,
  },
  {
    patch: 'M793 304Q833 285 859 293L887 315L881 339Q869 353 847 346L824 335L792 319Z',
    back: 'M798 299Q803 324 825 343L790 319V300Z',
    hair: 'M854 287Q868 308 887 314Q876 300 868 286',
    iris: 'M833 307C834 323 842 347 859 346C880 346 883 328 876 309Q854 304 833 307',
    edge: [817, 314, 838, 304, 864, 304, 881, 312],
    shut: [817, 328, 840, 348, 868, 343, 881, 329],
    lash: [827, 334],
    cap: [833, 310, 850, 305, 862, 306, 877, 311],
    center: 856,
  },
  {
    patch:
      'M939 305L941 291Q961 277 993 276L1012 270L1005 278L1040 284L1041 304L1014 315L992 339L960 339Z',
    back: 'M1024 269Q1029 296 1013 317L1044 304V281Z',
    iris: 'M957 296C954 316 962 334 980 334C1000 334 1009 313 1004 290Q980 288 957 296',
    edge: [1020, 293, 999, 287, 966, 289, 941, 303],
    shut: [1016, 313, 1000, 335, 966, 335, 945, 319],
    lash: [1015, 313],
    cap: [957, 299, 969, 292, 993, 290, 1004, 293],
    center: 982,
  },
]
for (const eye of eyes) {
  eye.backLine = new Path2D(eye.back.split('L')[0])
  for (const key of ['patch', 'back', 'hair', 'iris']) {
    if (eye[key]) eye[key] = new Path2D(eye[key])
  }
}

const actors = [
  {
    x: 358,
    side: 1,
    mask: new Path2D(split + 'H0V0Z'),
    lock: 'M98 115L235 0H298L302 49Q171 83 151 202H93Z',
    pivot: [289, 54],
    eyes: [0, 1],
  },
  {
    x: 919,
    side: -1,
    mask: new Path2D(split + 'H1254V0Z'),
    lock: 'M720 140V0H898L890 48Q803 41 761 139Z',
    pivot: [887, 35],
    eyes: [2, 3],
  },
]
for (const a of actors) {
  a.hair = new Path2D(a.lock)
  a.base = new Path2D(a.mask)
  a.base.addPath(a.hair)
  a.eyes = a.eyes.map((i) => eyes[i])
}

function blinkAt(ms, hold) {
  const p = Math.max(0, Math.min(1, ms / 95, (245 + hold - ms) / 150))
  return p * p * (3 - 2 * p)
}

function drawEye(c, img, eye, [dx, dy], blink) {
  if (!blink && Math.abs(dx) + Math.abs(dy) < 0.02) return
  const { center, edge, shut, lash } = eye
  const upper = edge.map((v, i) => v + (shut[i] - v) * blink)
  const [x, y, u, v, w, z, r, s] = upper
  c.save()
  if (blink) {
    c.save()
    c.clip(eye.patch)
    c.fillStyle = '#fceae5'
    c.fillRect(center - 70, 265, 140, 95)
    // 睫毛移开后，补齐太阳穴发束及被遮挡的刘海尖。
    c.fillStyle = '#eee6f6'
    c.fill(eye.back)
    c.restore()
    c.save()
    c.strokeStyle = '#625588'
    c.lineWidth = 2.6
    c.lineCap = 'round'
    c.stroke(eye.backLine)
    if (eye.hair) {
      c.beginPath()
      if (center === 298) {
        c.moveTo(255, 291)
        c.quadraticCurveTo(249, 316, 266, 344)
      } else {
        c.moveTo(811, 290)
        c.quadraticCurveTo(806, 317, 825, 343)
      }
      c.stroke()
    }
    c.restore()
  }
  if (blink < 1) {
    // 先清除原虹膜的下边缘，再通过动态眼裂显示眼白。
    c.save()
    c.beginPath()
    c.rect(center - 32, Math.max(edge[1], edge[7]) + 1, 64, 46)
    c.clip()
    c.strokeStyle = '#fceae5'
    c.lineWidth = 4
    c.stroke(eye.iris)
    c.clip(eye.iris)
    c.fillStyle = '#fceae5'
    c.fillRect(center - 30, 280, 60, 72)
    c.restore()
    c.save()
    c.beginPath()
    c.moveTo(x, y)
    c.bezierCurveTo(u, v, w, z, r, s)
    c.bezierCurveTo(
      shut[4] + (r > x ? 9 : -9),
      shut[5] + 12,
      shut[2],
      shut[3] + 9,
      shut[0],
      shut[1],
    )
    c.quadraticCurveTo(x + (x < center ? -5 : 5), y + 8, x, y)
    c.clip()
    c.fillStyle = '#fff7f6'
    c.fillRect(center - 55, 280, 110, 75)
    // 虹膜整体平移，用原图上沿以下的颜色向上延展，避免采入固定睫毛。
    c.translate(dx, dy)
    c.fillStyle = center < 600 ? '#482c65' : '#3254ad'
    c.beginPath()
    c.moveTo(...eye.cap.slice(0, 2))
    c.bezierCurveTo(...eye.cap.slice(2, 8))
    c.lineTo(eye.cap[6], 280)
    c.lineTo(eye.cap[0], 280)
    c.fill()
    c.clip(eye.iris)
    c.drawImage(img, center - 29, 280, 58, 72, center - 29, 280, 58, 72)
    c.restore()
  }
  if (!blink) {
    c.beginPath()
    c.moveTo(x, y)
    c.bezierCurveTo(u, v, w, z, r, s)
    c.strokeStyle = '#301b39'
    c.lineWidth = 2.3
    c.stroke()
  } else {
    const mix = (a, b) => a + (b - a) * blink
    const sign = x < center ? -1 : 1
    c.fillStyle = '#311b38'
    c.beginPath()
    c.moveTo(x, y)
    c.bezierCurveTo(u, v, w, z, r, s)
    const thickness = 11 - 6 * blink
    c.bezierCurveTo(w, z - thickness, u, v - thickness, x, y - thickness * 0.65)
    c.lineTo(x + sign * (19 - 8 * blink), y - thickness)
    c.lineTo(x + sign * 4, y + 1)
    c.lineTo(mix(lash[0], x - sign * 4), mix(lash[1], y + 7))
    c.lineTo(x - sign * 3, y - 1)
    c.closePath()
    c.fill()
    c.beginPath()
    c.moveTo(x - sign * 5, y + (v - y) * 0.22 - 1)
    c.lineTo(x - sign * 2, y - thickness * 1.2)
    c.lineTo(x - sign * 14, y + (v - y) * 0.48 - thickness * 0.28)
    c.fill()
  }
  if (blink && eye.hair) {
    c.save()
    c.lineJoin = 'round'
    c.fillStyle = '#eee6f6'
    c.strokeStyle = '#625588'
    c.lineWidth = 2
    c.fill(eye.hair)
    c.stroke(eye.hair)
    c.restore()
  }
  c.restore()
}

function face(c, img, a, gaze, blink, mood) {
  for (const eye of a.eyes) drawEye(c, img, eye, gaze, blink)

  if (!mood) return
  c.fillStyle = '#fceae6'
  c.fillRect(a.x - 9, 366, 18, 12)
  c.beginPath()
  if (mood === 2) c.ellipse(a.x, 372, 5, 7, 0, 0, 7)
  else {
    c.moveTo(a.x - 11, 369)
    c.quadraticCurveTo(a.x, 381, a.x + 11, 369)
  }
  c.lineWidth = 2.8
  c.strokeStyle = '#a65160'
  c.stroke()
  c.fillStyle = '#ff798c47'
  for (const { center: x } of a.eyes) {
    c.beginPath()
    c.ellipse(x, 353, 14, 5, 0, 0, 7)
    c.fill()
  }
}

/** 挂载关于页双角色。图片加载失败时通知页面隐藏画布，离开页面调用 destroy。 */
export function mountMascots(canvas, src, onError, speak) {
  const c = canvas.getContext('2d')
  const img = new Image()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const events = new AbortController()
  const options = { signal: events.signal }
  let ready = false,
    visible = true,
    frame = 0,
    time = 0,
    last = 0
  let focus = -1,
    start = -5000,
    reaction = 'rest',
    pointer = null
  // 星光只在上一次传递结束后接收新的起点，角色受力独立叠加。
  let starStart = -Infinity
  let sender = 0
  const poses = actors.map(() => ({ lean: 0, speed: 0, lift: 0, velocity: 0, tap: -Infinity }))
  const gaze = [
    [0, 0],
    [0, 0],
  ]
  function draw(dt = 0) {
    const size = Math.min(1254, Math.ceil(canvas.clientWidth * devicePixelRatio))
    if (!size) return
    if (canvas.width !== size) canvas.width = canvas.height = size
    c.setTransform(size / 1254, 0, 0, size / 1254, 0, 0)
    c.clearRect(0, 0, 1254, 1254)
    const still = reduced.matches
    const age = time - start
    const pair = reaction === 'click' || reaction === 'repeat'
    const sleeping = reaction === 'sleep'
    const excited = reaction === 'available'
    const checking = reaction === 'checking'
    const happy = reaction === 'current' || reaction === 'enter'
    const sad = reaction === 'offline'
    actors.forEach((a, i) => {
      const t = time / 1000
      const pose = poses[i]
      const local = pair ? time - pose.tap : age - (focus === i ? 0 : 390)
      const hovering = reaction === 'hover' && focus === i
      // 阻尼回弹保留上帧速度，移出或再次点击时姿态连续。
      if (still) {
        pose.lean = pose.speed = pose.lift = pose.velocity = 0
      } else if (dt) {
        const steps = Math.ceil(dt / 12)
        const step = dt / steps / 1000
        for (let n = 0; n < steps; n++) {
          pose.speed += ((Number(hovering) - pose.lean) * 155 - pose.speed * 19) * step
          pose.lean += pose.speed * step
          pose.velocity += (-pose.lift * 180 - pose.velocity * 16) * step
          pose.lift += pose.velocity * step
        }
      }
      const pulse =
        (happy || excited) && local > 0 && local < 650 ? Math.sin((local * Math.PI) / 650) : 0
      const jump =
        excited && local > 0 && local < 1080
          ? Math.abs(Math.sin((local * Math.PI) / 360)) * (1 - local / 1080)
          : 0
      const sway = still
        ? 0
        : Math.sin(t * 2.1 + i) * 0.025 +
          (pulse * 0.045 + pose.speed * 0.006 + pose.lift * 0.001) * a.side
      const breath = still ? 0 : Math.sin(t * 1.75 + i * 2) * 4
      const phase = (time + 1300 * i + 900) % (4100 + i * 740)
      const blink = sleeping
        ? still
          ? 1
          : Math.min(1, age / 350)
        : still
          ? 0
          : Math.max(blinkAt(phase, 35), pair || happy ? blinkAt(local - 100, 135) : 0)
      const g = gaze[i]
      for (let k = 0; k < 2; k++) {
        const target = checking
          ? k
            ? 1
            : Math.sin(t * 4) * 4
          : sad
            ? k
              ? 2
              : 0
            : pair
              ? k
                ? 0
                : a.side * 4
              : pointer
                ? Math.tanh((pointer[k] - (k ? 318 : a.x)) / 360) * (k ? 2 : 4)
                : 0
        g[k] += ((still ? 0 : target) - g[k]) * (still ? 1 : 0.24)
      }
      c.save()
      c.translate(a.x, 1220 - (still ? 0 : jump * 70 + Math.max(0, pose.lift)))
      c.rotate(still ? 0 : a.side * (pulse * 0.016 + pose.lean * 0.029 + pose.lift * 0.00062))
      c.scale(
        1,
        1 +
          (breath -
            (still ? 0 : pulse * 13 - Math.min(0, pose.lift) + (sleeping ? 36 : sad ? 21 : 0))) /
            1220,
      )
      c.translate(-a.x, -1220)
      c.save()
      c.clip(a.base, 'evenodd')
      c.drawImage(img, 0, 0)
      c.restore()
      c.save()
      c.translate(...a.pivot)
      c.rotate(sway)
      c.translate(-a.pivot[0], -a.pivot[1])
      c.clip(a.hair)
      c.drawImage(img, 0, 0)
      c.restore()
      const mood =
        sad || checking
          ? 2
          : excited || happy || hovering
            ? 1
            : pair && local >= 0 && local < 1350
              ? local < 380
                ? 2
                : 1
              : 0
      face(c, img, a, g, blink, mood)
      c.restore()
    })
    const flight = time - starStart
    if (pair && flight < 2080) {
      const progress = Math.min(1, flight / 1250)
      const p = still ? 0.5 : progress * progress * (3 - 2 * progress)
      const x = sender === 0 ? 528 + 216 * p : 744 - 216 * p
      c.save()
      c.translate(x, 162 - 92 * Math.sin(Math.PI * p))

      c.globalAlpha = Math.max(0, Math.min(1, (2080 - flight) / 450))
      c.fillStyle = '#9471de'
      c.strokeStyle = 'white'
      c.lineWidth = 4
      const star = new Path2D('M0 -31Q4 -5 24 0Q4 5 0 31Q-4 5 -24 0Q-4 -5 0 -31')
      c.stroke(star)
      c.fill(star)
      c.restore()
    }
    if (checking || sad || sleeping || excited || reaction === 'current') {
      c.save()
      c.translate(626, 128)
      c.strokeStyle = '#9471de'
      c.lineWidth = 15
      c.lineCap = 'round'
      c.lineJoin = 'round'
      if (checking) {
        if (!still) c.rotate(age / 220)
        c.beginPath()
        c.arc(0, 0, 43, 0, Math.PI * 1.55)
        c.stroke()
      } else {
        const shape = sleeping
          ? 'M-40 0H-4L-40 44H-4 M8 -48H46L8 -6H46'
          : sad
            ? 'M-36 -36L36 36 M36 -36L-36 36'
            : excited
              ? 'M0 -52V14 M0 48V50'
              : 'M-44 0L-12 33L45 -36'
        c.stroke(new Path2D(shape))
      }
      c.restore()
    }
  }
  function tick(now) {
    if (now - last >= 32) {
      const dt = Math.min(60, now - last)
      time += dt
      last = now
      draw(dt)
    }
    frame = requestAnimationFrame(tick)
  }
  function refresh() {
    cancelAnimationFrame(frame)
    if (!ready || !visible || document.hidden) return
    draw()
    last = performance.now()
    if (!reduced.matches) frame = requestAnimationFrame(tick)
  }
  const unbind = bindMascotEvents(canvas, (next, actor) => {
    const clicked = next === 'click' || next === 'repeat'
    if (clicked) {
      if (time - starStart >= 2080) {
        starStart = time
        sender = actor
      }
      const pose = poses[actor]
      pose.tap = time
      pose.velocity = Math.min(1050, Math.max(0, pose.velocity) + (next === 'repeat' ? 960 : 680))
    } else {
      starStart = -Infinity
    }
    if (next !== 'hover' || reaction === 'rest' || reaction === 'enter' || reaction === 'hover')
      speak(next, actor)
    else speak('rest', actor)
    reaction = next
    focus = actor
    start = time
    if (reduced.matches || !frame) refresh()
  })
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting
    refresh()
  })
  observer.observe(canvas)
  const resize = new ResizeObserver(refresh)
  resize.observe(canvas)
  document.addEventListener('visibilitychange', refresh, options)
  reduced.addEventListener('change', refresh, options)
  window.addEventListener(
    'pointermove',
    (e) => {
      const box = canvas.getBoundingClientRect()
      pointer = [e.clientX - box.left, e.clientY - box.top].map((v) => (1254 * v) / box.width)
    },
    options,
  )
  document.addEventListener('pointerleave', () => (pointer = null), options)
  img.onload = () => {
    ready = true
    refresh()
  }
  img.onerror = onError
  img.src = src
  return {
    destroy() {
      ready = false
      img.onload = img.onerror = null
      unbind()
      cancelAnimationFrame(frame)
      events.abort()
      observer.disconnect()
      resize.disconnect()
    },
  }
}
