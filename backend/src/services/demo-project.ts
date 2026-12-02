import type { Connection, SqlValue } from '../db/connection.js'

const marker = 'xiaoban-demo-lantern-v1'
/** 管理路由已验证公司权限；事务锁使同公司重复初始化幂等，不产生生成任务或文件。 */
export async function initializeDemo(db: Connection, tenant: string) {
  return db.transaction(async tx => {
    await tx.lock('demo-project:' + tenant)
    if (!await tx.get("SELECT id FROM tenants WHERE id=? AND kind='company'", [tenant])) throw new Error('公司不存在')
    const prior = await tx.get<{id:number}>('SELECT id FROM dramas WHERE tenant_id=? AND metadata=?', [tenant, marker])
    if (prior) return {id:prior.id, created:false}
    const stamp = new Date().toISOString()
    async function insert(table: string, values: Record<string, SqlValue>) {
      const data = {tenant_id:tenant, ...values}
      const row = await tx.get<{id:number}>(`INSERT INTO ${table} (${Object.keys(data).join(',')}) VALUES (${Object.keys(data).map(()=>'?').join(',')}) RETURNING id`, Object.values(data))
      if (!row) throw new Error('示例初始化失败')
      return row.id
    }
    const script='《晚归的灯》\n场景：雨后社区书屋，傍晚。\n人物：小林（青年志愿者），阿禾（书屋管理员）。\n小林抱着修好的台灯走进书屋：“赶在关门前修好了。”阿禾放下书：“那就让它再陪一个故事。”两人点亮台灯，一起把一本书放到窗边。灯光映在雨后的玻璃上。'
    const drama = await insert('dramas',{title:'示例｜晚归的灯',description:'原创预填示例，所有图片和视频均待生成；不会自动调用模型。',metadata:marker,style:'3d',status:'draft',created_at:stamp,updated_at:stamp})
    const episode = await insert('episodes',{drama_id:drama,episode_number:1,title:'晚归的灯',content:script,script_content:script,status:'draft',created_at:stamp,updated_at:stamp})
    const actors=[]
    for(const [name,appearance] of [['小林','青年志愿者，深蓝外套，短发，手持台灯'],['阿禾','成年书屋管理员，米色针织衫，温和神态']]){
      const id=await insert('characters',{drama_id:drama,name,appearance,description:appearance,created_at:stamp,updated_at:stamp});actors.push(id)
      await insert('episode_characters',{episode_id:episode,character_id:id,created_at:stamp})
    }
    const scene=await insert('scenes',{drama_id:drama,episode_id:episode,location:'雨后社区书屋',time:'傍晚',prompt:'温暖的社区书屋，傍晚，木书架，窗外雨后街道，桌上一盏旧台灯，无文字水印',created_at:stamp,updated_at:stamp})
    await insert('episode_scenes',{episode_id:episode,scene_id:scene,created_at:stamp})
    const shots=[['归来','中景，小林推门进入书屋，怀抱旧台灯，窗外雨后微光','小林缓步进门，将台灯放到木桌，镜头缓慢推进'],['点亮','近景，阿禾与小林在木桌旁，台灯被点亮，温暖柔光','阿禾轻按开关，灯光亮起，两人微笑，镜头稳定'],['故事开始','远景，两人在窗边放下一本书，书屋暖光与窗外冷色对比','两人轻轻放下书，镜头缓慢拉远，雨滴沿窗滑落']]
    for(const [index,[title,image,video]] of shots.entries()){
      const id=await insert('storyboards',{episode_id:episode,scene_id:scene,storyboard_number:index+1,title,image_prompt:image,video_prompt:video,description:video,duration:5,status:'pending',created_at:stamp,updated_at:stamp})
      for(const actor of actors) await tx.run('INSERT INTO storyboard_characters(tenant_id,storyboard_id,character_id) VALUES(?,?,?)',[tenant,id,actor])
    }
    return {id:drama,created:true}
  })
}
