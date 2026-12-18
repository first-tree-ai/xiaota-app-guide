// Sharing reads a small allowlist. Never render a screenshot, a user note or the entire API response.
export function shareFacts({ days, activity }, theme) {
  const dates = days.map((day) => day.date);
  const range = [dates[0], dates[6]].map((s) => s.slice(5).replace('-', '.')).join(' – ');
  if (theme === 'meal') {
    const count = days.filter((day) => day.meals > 0).length;
    return count ? { range, count } : null;
  }
  const active = days.map((day) => day.trained === true);
  const count = active.filter(Boolean).length;
  const complete = (!activity || activity.minutes_recorded === activity.workouts) &&
    days.every((d, i) => !active[i] || d.minutes > 0);
  const minutes = complete ? days.reduce((n, day, i) => n + (active[i] ? day.minutes : 0), 0) : 0;
  return count ? { range, count, active, minutes } : null;
}

const $ = (id) => document.getElementById(id);
const ink = '#fff9ef';
const red = '#ff3e24';

async function loadImage(url) {
  const image = new Image();
  image.src = url;
  await image.decode();
  return image;
}

async function draw(theme, facts, scene, ownPhoto) {
  const sport = theme === 'run';
  const [photo, title] = await Promise.all([
    loadImage(ownPhoto || '/' + scene + '.webp'),
    loadImage('/' + theme + '-title.svg'),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = 1080;
  canvas.height = 1440;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#101010';
  ctx.fillRect(0, 0, 1080, 1440);
  const scale = Math.max(1080 / photo.width, 1440 / photo.height);
  const w = photo.width * scale, h = photo.height * scale;
  ctx.drawImage(photo, (1080 - w) / 2, (1440 - h) / 2, w, h);
  const shade = ctx.createLinearGradient(0, 0, 0, 1440);
  shade.addColorStop(0, ownPhoto ? '#000b' : '#0004');
  shade.addColorStop(.28, 'transparent');
  shade.addColorStop(sport ? .55 : .72, 'transparent');
  shade.addColorStop(1, sport ? '#070607fa' : '#160c06e6');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, 1080, 1440);

  const print = (s, x, y, size, weight = 500, color = ink, align = 'left') => {
    ctx.font = weight + ' ' + size + 'px "Helvetica Neue", Arial, "PingFang SC", "Noto Sans CJK SC", sans-serif';
    ctx.fillStyle = color;
    ctx.textAlign = align;
    ctx.fillText(s, x, y);
  };
  const { range, count, active, minutes } = facts;
  if (sport) {
    ctx.drawImage(title, 58, 62, 478, 136);
    print(range, 1016, 99, 39, 700, ink, 'right');
    const number = String(minutes || count);
    ctx.save();
    ctx.translate(45, 1166);
    ctx.textAlign = "left";
    ctx.transform(.85, 0, -.19, 1, 0, 0);
    ctx.font = '1000 344px "Arial Black", Arial, sans-serif';
    ctx.fillStyle = ink;
    ctx.lineWidth = 8;
    ctx.strokeStyle = ink;
    ctx.strokeText(number, 0, 0, 590);
    ctx.fillText(number, 0, 0, 590);
    const width = Math.min(590, ctx.measureText(number).width) * .85;
    ctx.restore();
    print(minutes ? '分钟' : '天', 78 + width, 1163, 58, 800);
    print(minutes ? '本周运动  ' + count + '  天' : '本周运动', 1014, 1163, 43, 700, ink, 'right');
    active.forEach((done, i) => {
      const x = 62 + 138 * i;
      ctx.save();
      ctx.translate(x, 1221);
      ctx.transform(1, 0, -.28, 1, 0, 0);
      ctx.fillStyle = done ? red : '#ffffff4d';
      ctx.fillRect(0, 0, 122, 17);
      ctx.restore();
      print('一二三四五六日'[i], x + 55, 1290, 31, 600, done ? ink : '#ccc5c2', 'center');
    });
  } else {
    ctx.drawImage(title, 256, 66, 622, 201);
    print('一周食记   /   记录 ' + count + ' 天', 62, 1264, 46, 500);
    print(range, 1015, 1264, 41, 400, ink, 'right');
    ctx.fillStyle = '#fff9ef88';
    ctx.fillRect(62, 1310, 956, 2);
  }
  print('小塔   /   每日薄肌', 62, 1381, 32, 500, '#fffcf2');
  if (!ownPhoto) print('AI 配图', 1015, 1381, 26, 400, '#ddd7cd', 'right');
  return canvas.toDataURL('image/png');
}

export async function preview(week, preferred, photos) {
  const options = ['run', 'meal'].filter((key) => shareFacts(week, key));
  if (!options.length) return;
  const dialog = $('preview'), swap = $('switch-card'), picker = $('photo');
  let closed = false;
  const show = async (theme, ownPhoto) => {
    swap.disabled = picker.disabled = true;
    try {
      const png = await draw(theme, shareFacts(week, theme), photos[theme], ownPhoto);
      if (closed) return;
      $('poster').src = $('download').href = png;
      $('save-hint').textContent = '长按图片也可保存';
      $('download').download = theme === 'run' ? '一周运动.png' : '一周食记.png';
      swap.hidden = options.length === 1;
      swap.textContent = theme === 'run' ? '饮食卡' : '运动卡';
      // A personal picture belongs to this single preview, never carry it into a different card.
      swap.onclick = () => show(theme === 'run' ? 'meal' : 'run').catch(failed);
      picker.onchange = async () => {
        const file = picker.files[0];
        if (!file) return;
        picker.value = '';
        const url = URL.createObjectURL(file);
        try { await show(theme, url); } catch { failed(); } finally { URL.revokeObjectURL(url); }
      };
    } finally {
      swap.disabled = picker.disabled = false;
    }
  };
  const failed = () => { $('save-hint').textContent = '换图失败，请重试'; };
  await show(options.includes(preferred) ? preferred : options[0]);
  $('dismiss').onclick = () => dialog.close();
  dialog.onclose = () => {
    closed = true;
    $('poster').removeAttribute('src');
    $('download').removeAttribute('href');
    picker.onchange = swap.onclick = null;
  };
  dialog.showModal();
}
