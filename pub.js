
const fs = require('fs');
const path = require('path');
/** 支持的文件格式 */
const txtSet = new Set(['.json','.js','.plist','.pem','atlas'])
const base64Set = new Set(['.wasm','.png','.jpg','.gif','wav','.bin','.mp3','.ttf','.dbbin','mp4'])
/** return */
let res = {}
function traverseFolder(folderPath) {
    const files = fs.readdirSync(folderPath);
    // Editor.log(files);
    files.forEach(file => {
        const filePath = path.join(folderPath, file);
        const stat = fs.statSync(filePath);
        if (stat.isDirectory()) {
            traverseFolder(filePath); // 递归遍历子文件夹
        } else {
            // Editor.log(files);
            
            let dirName = path.dirname(filePath)
            // 解决mac系统和win系统之间路径分隔符的差异性
            dirName = dirName.replace(/\\/g,'/')
            dirName = dirName.split('build/web-mobile/')[1]
            dirName = path.join(dirName,file)
            dirName = dirName.replace(/\\/g,'/')
            let extName = path.extname(file)
            if(txtSet.has(extName)){
                res[dirName] = fs.readFileSync(filePath).toString()
            }
            else if(base64Set.has(extName)){
                res[dirName] = fs.readFileSync(filePath).toString('base64')
            }

            // Editor.log(dirName,extName);
            
            // if(file.indexof)
        }
    });
}
function getMap(folderPath){
    traverseFolder(folderPath)
    // Editor.log(res)
    return res
}
module.exports = getMap
 