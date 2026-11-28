(function(){
var nv=document.getElementById('nv'),mb=document.getElementById('mb');
if(mb)mb.addEventListener('click',function(){var o=nv.classList.toggle('open');mb.setAttribute('aria-expanded',o)});

var ref=document.getElementById('ref'),res=document.getElementById('res');
if(ref&&res){
var ev=[["Booking confirmed","10 Nov, 09:12"],["Picked up from shipper","12 Nov, 14:30"],["Departed origin port","15 Nov, 22:05"],["In transit by sea","Now"],["Customs clearance","Est. 03 Dec"],["Out for delivery","Est. 06 Dec"]];
var esc=function(s){return s.replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]})};
var show=function(){
var v=ref.value.trim();
if(!v){res.innerHTML='<p>Enter a reference number to see its status.</p>';return}
var h='<div class="card"><div class="row"><span>Lagos</span><span>Hamburg</span></div><div class="bar2"><i id="pb"></i></div><p style="margin:0;font-size:14px">Reference '+esc(v)+' · In transit</p><ul class="tl">';
ev.forEach(function(e,i){h+='<li class="'+(i<3?'d':i==3?'n':'')+'"><b>'+e[0]+'</b><span>'+e[1]+'</span></li>'});
h+='</ul><p style="font-size:13px">This is sample data. Connect your tracking system to show live status.</p></div>';
res.innerHTML=h;
requestAnimationFrame(function(){requestAnimationFrame(function(){var p=document.getElementById('pb');if(p)p.style.width='55%'})});
};
document.getElementById('go').addEventListener('click',show);
ref.addEventListener('keydown',function(e){if(e.key==='Enter')show()});
show();
}

var cf=document.getElementById('cf');
if(cf){
cf.addEventListener('submit',function(e){
e.preventDefault();
var g=function(i){return document.getElementById(i).value};
var body='Name: '+g('nm')+'\nEmail: '+g('em')+'\nService: '+g('sv')+'\n\n'+g('ms');
location.href='mailto:hello@swiftmove.example?subject='+encodeURIComponent('Quote request: '+g('sv'))+'&body='+encodeURIComponent(body);
var o=document.getElementById('ok');
o.style.display='block';
o.textContent='Your email app should open with your message ready to send. If it does not, message us on WhatsApp.';
});
}
})();
