# **Create playable advertising documents（playable AD）**

## What is a playable advertisement ?

It is a static HTML file that showcases the simple gameplay of your game application, making it convenient for you to present the core gameplay and content of the game to users, gain more accurate advertising audiences, and thus gain user growth

## Why do I need playable ad files ?

As is well known, the web mobile built by Cocos Creator can only be deployed on servers for trial play. When sharing your game, there are various issues such as bandwidth, server bottlenecks, cross domain, caching, and so on
After making it a static page, it can be used as a single page HTML for easy deployment, dissemination, portability, and testing

## Function

Create single page HTML

* Version support：2.4.*
* Language support：中文/English
* Platform support：In theory, it supports any platform, such as the common ones on the market. applovin、facebook、google、ironsource、mintegral、pangle、unity、liftoff、moloco、tiktok、vungle。（Because single page scalability is extremely high）

## Usage process

1. Building web-mobile![1715875139821](images/readme/1715875139821.png)
2. Open the plugin panel and click on build![1715875347947](images/readme/1715875347947.png)
3. After the construction is completed, the progress bar ends, and the console will output the result. Failure will also output an error. The note in the green box is the process 1. You can choose to compress the JavaScript code to reduce the entire file volume![1715875583197](images/readme/1715875583197.png)

## Plugin features

* No sdk, no sdk, no sdk (say important things three times). So the scalability is extremely high, and any new platform can be easily mastered
* Supports the vast majority of Cocos 2D components. For example, spin/list/article
* The supported file formats fully meet the requirements, including json/plist/js/mem/atlas
* The supported resource formats are also sufficiently rich, including wasm/png/jpg/gif/wav/bin/mp3/ttf/dbbin/mp4

## Attention

* The use of JavaScript plugins in the application is not supported. If your application uses JavaScript plugins, please cancel the loading on the web platform![1715875694997](images/readme/1715875694997.png)
* This build tool relies on the native build web mobile folder. If the native build template is modified by magic, it may cause the tool to fail to build the playad
* The completed folder path is: project directory/build/playAd

## Other

1. This is my first Cocos plugin. If there are any shortcomings, please understand and welcome everyone to correct it. Contact information is attached at the end of the article
2. At the beginning of the establishment of this plugin tool, it was a company project that needed to create playable advertisements. After spending 2 days collecting a large amount of information online, it was transformed from a Python project obtained from the Cocos forum. The renovation took about a week of free time in the evening. Sincere thanks to the forum leaders for their selfless dedication. Attached is the source [https://forum.cocos.org/t/topic/120482](https://forum.cocos.org/t/topic/120482). This project is a Python 3 project that only supports the window environment and will generate errors in the Mac environment. And the file structure is already chaotic, unable to start directly. If you understand, you can go and pick it up yourself.
3. Although the inspiration comes from free projects, the author has invested a lot of time and effort (no longer requiring Python to configure the environment, ignoring the system window and Mac to win everything). In order to respect knowledge and labor achievements, the price of this plugin tool only requires you to buy me a cup of coffee, which will leave you a lot of time to focus on projects and markets

## Contact information

* E-mail：hej6666@qq.com
* Wechat：hej6666
