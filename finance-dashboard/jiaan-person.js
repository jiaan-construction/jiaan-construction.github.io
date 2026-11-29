/* 嘉安员工身份组件（共享展示层，GH-20261130-01）。
   同一个人在各页显示同一套：头像（有已登记证件照用照片，没有用中文姓氏或英文首字母）、常用称呼、正式姓名、已核国籍。
   数据由生成器按 Worker UID 准备好（person_photos.py、display_names.py），页面只显示，不推断。
   输入 person = {name, legal, nation, photo, ref}；样式类名 avatar / identity / name-row / display-name / legal / flag / role。 */
const JiaanPerson = (function(){
  const NATION_NAME = {BD:{zh:'孟加拉',en:'Bangladesh'},CN:{zh:'中国',en:'China'},ID:{zh:'印度尼西亚',en:'Indonesia'},IN:{zh:'印度',en:'India'},LK:{zh:'斯里兰卡',en:'Sri Lanka'},MM:{zh:'缅甸',en:'Myanmar'},MY:{zh:'马来西亚',en:'Malaysia'},NP:{zh:'尼泊尔',en:'Nepal'},PH:{zh:'菲律宾',en:'Philippines'},SG:{zh:'新加坡',en:'Singapore'},TH:{zh:'泰国',en:'Thailand'},VN:{zh:'越南',en:'Vietnam'}};
  const PHOTO = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
  function make(tag, cls, text){
    const node = document.createElement(tag);
    if(cls) node.className = cls;
    if(text != null) node.textContent = text;
    return node;
  }
  function initials(name){
    const text = (name || '').trim();
    if(!text || text === '人员待核') return '·';
    if(/[㐀-鿿]/.test(text)) return [...text][0];
    const letters = text.split(/\s+/).map(part => [...part][0]).filter(ch => /[A-Za-z]/.test(ch || ''));
    if(letters.length >= 2) return (letters[0] + letters[1]).toUpperCase();
    if(letters.length === 1) return letters[0].toUpperCase();
    return [...text][0];
  }
  function flagEmoji(code){
    return /^[A-Z]{2}$/.test(code || '') ? String.fromCodePoint(...[...code].map(ch => 127397 + ch.charCodeAt(0))) : '';
  }
  function flag(code){
    const names = NATION_NAME[code], emoji = flagEmoji(code);
    if(!names || !emoji) return null;
    const button = make('button', 'flag', emoji);
    button.type = 'button';
    button.title = names.zh;
    button.setAttribute('aria-label', names.zh);
    button.setAttribute('aria-pressed', 'false');
    button.onclick = event => {
      event.stopPropagation();
      const open = button.getAttribute('aria-pressed') === 'true';
      button.setAttribute('aria-pressed', String(!open));
      button.textContent = open ? emoji : names.zh;
    };
    return button;
  }
  function avatar(person, options){
    const {size = 'lg', onOpen} = options || {};
    const node = make(onOpen ? 'button' : 'span', size === 'sm' ? 'avatar sm' : 'avatar');
    if(person && PHOTO.test(person.photo || '')){
      const img = make('img');
      img.src = person.photo;
      img.alt = '';
      img.decoding = 'async';
      node.classList.add('has-photo');
      node.append(img);
    } else node.textContent = initials(person && person.name);
    if(onOpen){
      node.type = 'button';
      node.setAttribute('aria-label', '查看 ' + ((person && person.name) || ''));
      node.onclick = onOpen;
    } else node.setAttribute('aria-hidden', 'true');
    return node;
  }
  function identity(person, options){
    const {size = 'lg', role = '', onOpen} = options || {};
    const row = make('div', size === 'sm' ? 'identity compact' : 'identity');
    const main = make('div', 'identity-main'), top = make('div', 'name-row');
    const heading = make(onOpen ? 'button' : (size === 'sm' ? 'strong' : 'h3'), 'display-name', person.name || '');
    if(onOpen){
      heading.type = 'button';
      heading.classList.add('identity-jump');
      heading.onclick = onOpen;
    }
    top.append(heading);
    const mark = flag(person.nation);
    if(mark) top.append(mark);
    main.append(top);
    if(person.legal) main.append(make('p', 'legal', person.legal));
    if(role) main.append(make('p', 'role', role));
    row.append(avatar(person, {size, onOpen}), main);
    return row;
  }
  return {initials, avatar, identity, flag, NATION_NAME};
})();
