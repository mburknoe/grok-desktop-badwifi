// F-074: shared by the inventory, status watch and markup scripts (history.rs
// splices this in). Written from observations of the DOM grok.com renders.
//
// BOT_SIGNALS is the one place for every selector and label that decides a
// bot's status. If "Copy bot row markup" shows something else, edit it here.
// The status words are mirrored by clean_status (history.rs) and BotStatus
// (src/lib/history/model.ts).
var BOT_SIGNALS={
  link:'a[href^="/bot/"],a[href^="https://grok.com/bot/"]',
  item:"[data-sidebar-item-label]",
  // The avatar wrapper's mascot state. Any value not listed in `resting` is work.
  stateAttr:"data-grok-state",
  resting:["","idle","neutral","empty","none","resting","sleep","sleepy","sleeping","asleep"],
  // Corner indicators, matched on aria-label: lower case, "contains".
  indicator:'[role="img"][aria-label]',
  attention:["needs you","needs attention"],
  unread:["unread"],
  working:["working"]
};

// attention > working > unread > idle. "unknown" when the row carries no signal.
function botStatus(row){
  var T=BOT_SIGNALS;
  function all(sel){var list=[].slice.call(row.querySelectorAll(sel));if(row.matches(sel))list.push(row);return list;}
  function has(text,words){for(var w=0;w<words.length;w++){if(text.indexOf(words[w])>=0)return true;}return false;}
  var found=false,working=false,attention=false,unread=false;
  var states=all("["+T.stateAttr+"]");
  for(var i=0;i<states.length;i++){
    found=true;
    if(T.resting.indexOf((states[i].getAttribute(T.stateAttr)||"").trim().toLowerCase())<0)working=true;
  }
  var marks=all(T.indicator);
  for(var j=0;j<marks.length;j++){
    var text=(marks[j].getAttribute("aria-label")||"").toLowerCase();
    if(has(text,T.attention))attention=found=true;
    else if(has(text,T.unread))unread=found=true;
    else if(has(text,T.working))working=found=true;
  }
  return attention?"attention":working?"working":unread?"unread":found?"idle":"unknown";
}

// The widest wrapper that still holds only this one row, so the avatar and its
// corner indicators are inside it.
function botRowOf(el){
  var T=BOT_SIGNALS;
  var row=el.closest("a[href]")||el;
  for(var hop=0;hop<4;hop++){
    if(row.matches('li,[data-sidebar="menu-item"]'))break;
    var up=row.parentElement;
    if(!up||/^(UL|OL|NAV|ASIDE|MAIN|BODY)$/.test(up.tagName))break;
    if(up.querySelectorAll(T.item).length>1||up.querySelectorAll(T.link).length>1)break;
    row=up;
  }
  return row;
}

function headerText(btn){var text=(btn.textContent||"").replace(/\s+/g," ").trim();if(text==="Bots"||text==="Projects"||text==="Chats")return text;return "";}
function header(btn){if(!btn.hasAttribute("data-panel-open")&&!btn.hasAttribute("aria-expanded")&&(btn.closest("[data-sidebar-item-label]")||btn.querySelector("[data-sidebar-item-label]")))return "";return headerText(btn);}
// The nearest section header above a sidebar item.
function sectionOf(el){var node=el;var guard=0;while(node&&guard<40){guard++;var prev=node.previousElementSibling;var hops=0;while(prev&&hops<40){hops++;if(prev.matches&&prev.matches("button")){var direct=header(prev);if(direct)return direct;}if(prev.querySelectorAll){var buttons=prev.querySelectorAll("button");for(var b=buttons.length-1;b>=0;b--){var hit=header(buttons[b]);if(hit)return hit;}}prev=prev.previousElementSibling;}node=node.parentElement;}return "";}

// A /bot/ link inside a conversation is not a sidebar row (F-046).
function inContent(el){return !!el.closest("main,article")&&!el.closest("nav,aside,[data-sidebar],[data-gd-grok-sidebar]");}

// Every bot row in the sidebar: linked rows and button-only ones under "Bots".
function botRows(){
  var T=BOT_SIGNALS,rows=[],cap=80;
  function add(el,key){
    var row=botRowOf(el);
    for(var i=0;i<rows.length;i++){if(rows[i].row===row||rows[i].row.contains(el))return;}
    if(rows.length<cap)rows.push({key:key,row:row});
  }
  var items=document.querySelectorAll(T.item);
  for(var i=0;i<items.length;i++){
    var el=items[i];
    var link=el.closest("a[href]")||el.querySelector("a[href]");
    var href=link?(link.getAttribute("href")||""):"";
    // Chats and projects are told apart by their link, without the header walk.
    if(/\/(?:c|chat|project)\//.test(href))continue;
    if(/\/bots?\//.test(href)||sectionOf(el)==="Bots")add(el,href||el.getAttribute("data-sidebar-item-label")||(el.textContent||"").trim().slice(0,80));
  }
  var links=document.querySelectorAll(T.link);
  for(var j=0;j<links.length;j++){if(!inContent(links[j]))add(links[j],links[j].getAttribute("href")||"");}
  return rows;
}
