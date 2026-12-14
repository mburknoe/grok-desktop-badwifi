// F-074: "Copy bot row markup". Reads only the bot rows' elements, never
// cookies, storage or the network. Text, hrefs and ids stay; secrets, emails
// and data: URLs do not.
var BOT_MARKUP={rows:12,row:4096,attr:120};

function scrubText(text){
  var uuid=/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
  return String(text)
    .replace(/data:[a-z0-9.+-]*\/[^\s"'()<>]*/gi,"data:[removed]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,"[email]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]*){0,4}/g,"[token]")
    .replace(/\bBearer\s+[A-Za-z0-9._~+\/=-]{8,}/gi,"Bearer [token]")
    .replace(/\b(?:sk|pk|rk|xai|ghp|gho)[-_][A-Za-z0-9_-]{12,}/g,"[token]")
    // A long unbroken run that mixes cases and digits, or is all hex. UUIDs are ids.
    .replace(/[A-Za-z0-9+\/_=-]{32,}/g,function(run){
      var rest=run.replace(uuid,"");
      if(rest.length<32)return run;
      if(/^[0-9a-f]+$/i.test(rest)||(/[a-z]/.test(rest)&&/[A-Z]/.test(rest)&&/[0-9]/.test(rest)))return "[token]";
      return run;
    });
}

// An inert, cleaned copy of one row as HTML.
function sanitizeRow(el){
  var doc=document.implementation.createHTMLDocument("");
  var copy=doc.importNode(el,true);
  var drop=copy.querySelectorAll("script,style,noscript,template,iframe,object,embed");
  for(var d=0;d<drop.length;d++)drop[d].remove();
  var walker=doc.createTreeWalker(copy,0x84);
  var nodes=[],node;
  while((node=walker.nextNode()))nodes.push(node);
  for(var t=0;t<nodes.length;t++){
    if(nodes[t].nodeType===8)nodes[t].remove();
    else nodes[t].nodeValue=scrubText(nodes[t].nodeValue);
  }
  var all=[copy].concat([].slice.call(copy.querySelectorAll("*")));
  for(var e=0;e<all.length;e++){
    var attrs=[].slice.call(all[e].attributes);
    for(var a=0;a<attrs.length;a++){
      var name=attrs[a].name.toLowerCase();
      var value=attrs[a].value;
      if(/token|secret|auth|csrf|nonce|cookie|session|passw|email/.test(name)||name==="value")value="[removed]";
      else if(name==="src"||name==="srcset"||name==="poster")value="[removed]";
      else{
        if(name==="href"||name==="xlink:href"||name==="action")value=value.replace(/[?#][\s\S]*$/,"?[removed]");
        value=scrubText(value.replace(/data:[\s\S]*$/i,"data:[removed]"));
      }
      if(value.length>BOT_MARKUP.attr)value=value.slice(0,BOT_MARKUP.attr)+"…";
      attrs[a].value=value;
    }
  }
  var html=copy.outerHTML;
  return html.length>BOT_MARKUP.row?html.slice(0,BOT_MARKUP.row)+"…":html;
}
