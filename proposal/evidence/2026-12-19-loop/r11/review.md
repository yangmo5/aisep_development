1. 恢复【已证实】：刷新失败致pulse永久假死
依据：process-application(PA):470,493,568-571、pulse-view(PV):109,117,132。refresh先++generation，!r.ok早退不重绘，isCurrent恒false。
复现：查询500点#refresh，恢复后直接播放/保存，播放失效且因stale静默吞错。

2. 生命周期【已证实/推测】：退出与401漏dispose/reset
依据：PV:10-12,23,120-121仅dispose解绑毁host、reset清草稿；PA仅484换岗调dispose，655退出只stop，503的401未调且未改session。
推测：未见session，置空interactive漏监听/host，否则重登留草稿；播中401不即停。复现：改格填名→退出/401→同页重登查草稿与监听。

3. 盲区与维护【已证实/推测】
盲区：check-tools-application:89,109,132-136试算仅1条，漏测compiler:251的edit/同名隔离；非法输入前端拦，后端拒写与seeder:2332非保存play零覆盖；未测重登/刷新失败。
维护：process-editors:41-44以.toString()+正则拼5文件，多行import/重名/闭包致崩；【推测】roles:[]时project-view:8与PA:467判权冲突。
复现：试算存两同名改一重启；直调传越界值与非保存play查库；加多行import构建。
