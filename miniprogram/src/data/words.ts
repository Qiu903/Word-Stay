import type { Word } from '@/types/word';

// 仅作云端词库就绪前的占位示例（按首字母各取 1 个），正式词库以云端 word_library 为准。
export const WORDS: Word[] = [
  {
    "word": "abandon",
    "phonetic": {
      "uk": "/əˈbændən/",
      "us": "/əˈbændən/"
    },
    "senses": [
      {
        "pos": "vt.",
        "cn": "放弃；抛弃"
      },
      {
        "pos": "n.",
        "cn": "放任；狂热"
      }
    ],
    "chunks": [
      {
        "chunk": "abandon oneself to",
        "cn": "沉溺于；陷入",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "He abandoned himself to despair.",
            "translation": "他陷入了绝望。",
            "chunkSurface": "abandoned himself to",
            "headSurface": "abandoned"
          },
          "normal": {
            "sentence": "After losing his job, he abandoned himself to drinking.",
            "translation": "失业后，他沉溺于饮酒。",
            "chunkSurface": "abandoned himself to",
            "headSurface": "abandoned"
          },
          "advanced": {
            "sentence": "It is easy to abandon oneself to despair when every effort seems to end in failure.",
            "translation": "当每一次努力似乎都以失败告终时，人很容易陷入绝望。",
            "chunkSurface": "abandon oneself to",
            "headSurface": "abandon"
          }
        }
      },
      {
        "chunk": "with abandon",
        "cn": "放纵地；尽情地",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "The children danced with abandon.",
            "translation": "孩子们尽情地跳舞。",
            "chunkSurface": "with abandon",
            "headSurface": "abandon"
          },
          "normal": {
            "sentence": "She threw herself into the project with abandon.",
            "translation": "她全身心地投入这个项目。",
            "chunkSurface": "with abandon",
            "headSurface": "abandon"
          },
          "advanced": {
            "sentence": "For a few hours, they sang and danced with abandon, as if the pressures of adult life had never existed.",
            "translation": "有几个小时，他们尽情唱歌跳舞，仿佛成年生活的压力从未存在过。",
            "chunkSurface": "with abandon",
            "headSurface": "abandon"
          }
        }
      },
      {
        "chunk": "abandon sb to sth",
        "cn": "使某人陷入；听任某人遭受",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "They abandoned him to his fate.",
            "translation": "他们任他听天由命。",
            "chunkSurface": "abandoned him to",
            "headSurface": "abandoned"
          },
          "normal": {
            "sentence": "The government should not abandon these people to poverty.",
            "translation": "政府不应让这些人陷入贫困。",
            "chunkSurface": "abandon these people to",
            "headSurface": "abandon"
          },
          "advanced": {
            "sentence": "To leave rural schools underfunded is to abandon a generation of children to limited opportunities.",
            "translation": "让农村学校资金不足，就等于让一代孩子失去机会。",
            "chunkSurface": "abandon a generation of children to",
            "headSurface": "abandon"
          }
        }
      }
    ]
  },
  {
    "word": "blame",
    "phonetic": {
      "uk": "/bleɪm/",
      "us": "/bleɪm/"
    },
    "senses": [
      {
        "pos": "vt.",
        "cn": "责怪；把…归咎于"
      },
      {
        "pos": "n.",
        "cn": "责任；责备"
      }
    ],
    "chunks": [
      {
        "chunk": "blame sb for",
        "cn": "因…责怪某人",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "Don't blame me for the mistake.",
            "translation": "别把错误怪到我头上。",
            "chunkSurface": "blame me for",
            "headSurface": "blame"
          },
          "normal": {
            "sentence": "The coach blamed the players for losing their concentration in the final minutes.",
            "translation": "教练责怪球员们在最后几分钟里注意力不集中。",
            "chunkSurface": "blamed the players for",
            "headSurface": "blamed"
          },
          "advanced": {
            "sentence": "Instead of blaming the weather for the poor harvest, the villagers began to ask whether the new farming methods had damaged the soil.",
            "translation": "村民们没有把歉收归咎于天气，而是开始追问新的耕作方法是否破坏了土壤。",
            "chunkSurface": "blaming the weather for",
            "headSurface": "blaming"
          }
        }
      },
      {
        "chunk": "be to blame",
        "cn": "应受责备；是…的责任",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "The driver was to blame for the accident.",
            "translation": "司机应对这起事故负责。",
            "chunkSurface": "was to blame for",
            "headSurface": "blame"
          },
          "normal": {
            "sentence": "It is unfair to say that one side is to blame for the failure of the talks.",
            "translation": "说谈判失败应归咎于某一方是不公平的。",
            "chunkSurface": "is to blame for",
            "headSurface": "blame"
          },
          "advanced": {
            "sentence": "Neither the students nor the teachers were entirely to blame for the confusion, since the timetable had been changed three times without anyone being told.",
            "translation": "学生和老师都不该为这场混乱负全责，因为课程表已被改过三次，却没有人得到通知。",
            "chunkSurface": "were entirely to blame for",
            "headSurface": "blame"
          }
        }
      }
    ]
  },
  {
    "word": "capable",
    "phonetic": {
      "uk": "/ˈkeɪpəbl/",
      "us": "/ˈkeɪpəbl/"
    },
    "senses": [
      {
        "pos": "adj.",
        "cn": "有能力的；能干的"
      }
    ],
    "chunks": [
      {
        "chunk": "be capable of",
        "cn": "有能力（做某事）",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "The machine is capable of printing colors.",
            "translation": "这台机器能够彩色打印。",
            "chunkSurface": "is capable of",
            "headSurface": "capable"
          },
          "normal": {
            "sentence": "A good teacher must be capable of explaining the same idea in several different ways.",
            "translation": "好老师必须能够用几种不同的方式讲解同一个概念。",
            "chunkSurface": "be capable of",
            "headSurface": "capable"
          },
          "advanced": {
            "sentence": "What impressed the interviewers was not her degree but the fact that she was capable of staying calm when three patients needed help at the same moment.",
            "translation": "打动面试官的不是她的学历，而是她在三位病人同时需要帮助时仍能保持冷静的能力。",
            "chunkSurface": "was capable of",
            "headSurface": "capable"
          }
        }
      },
      {
        "chunk": "more than capable of",
        "cn": "完全有能力（做某事）",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "She is more than capable of leading the team.",
            "translation": "她完全有能力带领这个团队。",
            "chunkSurface": "is more than capable of",
            "headSurface": "capable"
          },
          "normal": {
            "sentence": "Although he looks quiet, he is more than capable of defending his own ideas in a debate.",
            "translation": "尽管他看起来安静，却完全有能力在辩论中为自己的观点辩护。",
            "chunkSurface": "is more than capable of",
            "headSurface": "capable"
          },
          "advanced": {
            "sentence": "Having managed two smaller branches for a decade, she is more than capable of running the whole department, and her staff seem to know it already.",
            "translation": "她管理过两家较小的分店十年之久，完全有能力掌管整个部门，而她的下属似乎也早已心知肚明。",
            "chunkSurface": "is more than capable of",
            "headSurface": "capable"
          }
        }
      }
    ]
  },
  {
    "word": "depend",
    "phonetic": {
      "uk": "/dɪˈpend/",
      "us": "/dɪˈpend/"
    },
    "senses": [
      {
        "pos": "vi.",
        "cn": "依靠；取决于"
      }
    ],
    "chunks": [
      {
        "chunk": "depend on",
        "cn": "依靠；取决于",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "The result depends on the weather.",
            "translation": "结果取决于天气。",
            "chunkSurface": "depends on",
            "headSurface": "depends"
          },
          "normal": {
            "sentence": "Whether the plan works will depend on how quickly the local farmers accept it.",
            "translation": "计划能否奏效，将取决于当地农民多快接受它。",
            "chunkSurface": "depend on",
            "headSurface": "depend"
          },
          "advanced": {
            "sentence": "The success of any health campaign depends on whether people trust the doctors who carry it out and are willing to change habits formed over decades.",
            "translation": "任何健康宣传活动能否成功，都取决于人们是否信任实施它的医生，以及是否愿意改变几十年形成的习惯。",
            "chunkSurface": "depends on",
            "headSurface": "depends"
          }
        }
      },
      {
        "chunk": "it all depends",
        "cn": "视情况而定",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "It all depends on what you mean.",
            "translation": "这要看你指的是什么。",
            "chunkSurface": "It all depends",
            "headSurface": "depends"
          },
          "normal": {
            "sentence": "It all depends on whether the manager is willing to change the schedule.",
            "translation": "这完全取决于经理是否愿意调整日程。",
            "chunkSurface": "It all depends",
            "headSurface": "depends"
          },
          "advanced": {
            "sentence": "It all depends on how the new policy is received by the very families it is meant to help, and no one can predict that with confidence.",
            "translation": "这完全取决于新政策如何被它本要帮助的那些家庭接受，而没有人能自信地预测这一点。",
            "chunkSurface": "It all depends",
            "headSurface": "depends"
          }
        }
      }
    ]
  },
  {
    "word": "effort",
    "phonetic": {
      "uk": "/ˈefət/",
      "us": "/ˈefərt/"
    },
    "senses": [
      {
        "pos": "n.",
        "cn": "努力；尝试"
      },
      {
        "pos": "n.",
        "cn": "费力的事"
      }
    ],
    "chunks": [
      {
        "chunk": "spare no effort",
        "cn": "不遗余力",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "The staff spared no effort to help us.",
            "translation": "工作人员不遗余力地帮助我们。",
            "chunkSurface": "spared no effort",
            "headSurface": "effort"
          },
          "normal": {
            "sentence": "The rescue team spared no effort to reach the village before dark.",
            "translation": "救援队不遗余力，力争在天黑前赶到那个村庄。",
            "chunkSurface": "spared no effort",
            "headSurface": "effort"
          },
          "advanced": {
            "sentence": "In the weeks before the exhibition, the volunteers spared no effort to make sure that every painting was hung at the right height and lit properly.",
            "translation": "展览前的几周里，志愿者们不遗余力，确保每幅画都挂在合适的高度，并配好灯光。",
            "chunkSurface": "spared no effort",
            "headSurface": "effort"
          }
        }
      },
      {
        "chunk": "in an effort to",
        "cn": "为了；试图",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "She got up early in an effort to finish the report.",
            "translation": "她起得很早，想努力完成报告。",
            "chunkSurface": "in an effort to",
            "headSurface": "effort"
          },
          "normal": {
            "sentence": "The city has planted thousands of trees in an effort to clean the air.",
            "translation": "这座城市种了数千棵树，以努力净化空气。",
            "chunkSurface": "in an effort to",
            "headSurface": "effort"
          },
          "advanced": {
            "sentence": "Several schools have shortened their lunch breaks in an effort to stop students from leaving the campus, a decision that has pleased parents but annoyed the shop owners nearby.",
            "translation": "几所学校缩短了午休时间，试图阻止学生离开校园；这一决定让家长满意，却惹恼了附近的店主。",
            "chunkSurface": "in an effort to",
            "headSurface": "effort"
          }
        }
      }
    ]
  },
  {
    "word": "state",
    "phonetic": {
      "uk": "/steɪt/",
      "us": "/steɪt/"
    },
    "senses": [
      {
        "pos": "n.",
        "cn": "状态；情形"
      },
      {
        "pos": "n.",
        "cn": "州；国家"
      },
      {
        "pos": "vt.",
        "cn": "陈述；声明"
      }
    ],
    "chunks": [
      {
        "chunk": "in a state of",
        "cn": "处于……状态",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "The old house is in a state of ruin.",
            "translation": "这座老房子破败不堪。",
            "chunkSurface": "in a state of",
            "headSurface": "state"
          },
          "normal": {
            "sentence": "After the earthquake, the whole town was in a state of shock.",
            "translation": "地震过后，整个小镇陷入震惊之中。",
            "chunkSurface": "in a state of",
            "headSurface": "state"
          },
          "advanced": {
            "sentence": "The economy remained in a state of uncertainty long after the crisis had officially ended.",
            "translation": "危机正式结束很久之后，经济仍处于不确定状态。",
            "chunkSurface": "in a state of",
            "headSurface": "state"
          }
        }
      },
      {
        "chunk": "state of affairs",
        "cn": "事态；局面",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "The state of affairs worried everyone.",
            "translation": "这种局面让所有人都很担心。",
            "chunkSurface": "state of affairs",
            "headSurface": "state"
          },
          "normal": {
            "sentence": "Nobody expected the state of affairs to improve so quickly.",
            "translation": "没有人预料到局面会这么快好转。",
            "chunkSurface": "state of affairs",
            "headSurface": "state"
          },
          "advanced": {
            "sentence": "The report painted a grim picture of the state of affairs in rural schools.",
            "translation": "这份报告描绘了农村学校令人担忧的状况。",
            "chunkSurface": "state of affairs",
            "headSurface": "state"
          }
        }
      }
    ]
  },
  {
    "word": "might",
    "phonetic": {
      "uk": "/maɪt/",
      "us": "/maɪt/"
    },
    "senses": [
      {
        "pos": "aux.",
        "cn": "可能；也许"
      },
      {
        "pos": "n.",
        "cn": "力量；威力"
      }
    ],
    "chunks": [
      {
        "chunk": "might as well",
        "cn": "不妨；还不如",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "You might as well stay for dinner.",
            "translation": "你不妨留下来吃晚饭。",
            "chunkSurface": "might as well",
            "headSurface": "might"
          },
          "normal": {
            "sentence": "Since the train has left, we might as well take a taxi.",
            "translation": "既然火车已经开走，我们不如打车。",
            "chunkSurface": "might as well",
            "headSurface": "might"
          },
          "advanced": {
            "sentence": "With no chance of catching the last bus, they decided they might as well walk home.",
            "translation": "既然赶不上末班车，他们决定索性走回家。",
            "chunkSurface": "might as well",
            "headSurface": "might"
          }
        }
      },
      {
        "chunk": "with all one's might",
        "cn": "竭尽全力",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "He pushed the door with all his might.",
            "translation": "他用尽全力推门。",
            "chunkSurface": "with all his might",
            "headSurface": "might"
          },
          "normal": {
            "sentence": "She shouted for help with all her might, but nobody came.",
            "translation": "她拼命呼救，却没有人来。",
            "chunkSurface": "with all her might",
            "headSurface": "might"
          },
          "advanced": {
            "sentence": "The crew rowed with all their might against the current, knowing the shore was still far away.",
            "translation": "船员们拼尽全力逆流划船，明知岸边还很远。",
            "chunkSurface": "with all their might",
            "headSurface": "might"
          }
        }
      }
    ]
  },
  {
    "word": "part",
    "phonetic": {
      "uk": "/pɑːt/",
      "us": "/pɑːrt/"
    },
    "senses": [
      {
        "pos": "n.",
        "cn": "部分；角色"
      },
      {
        "pos": "v.",
        "cn": "分开；分离"
      }
    ],
    "chunks": [
      {
        "chunk": "play a part in",
        "cn": "在……中起作用；参与",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "Everyone can play a part in protecting the environment.",
            "translation": "每个人都能为保护环境出一份力。",
            "chunkSurface": "play a part in",
            "headSurface": "part"
          },
          "normal": {
            "sentence": "Social media plays a part in shaping public opinion.",
            "translation": "社交媒体在塑造舆论方面起着作用。",
            "chunkSurface": "plays a part in",
            "headSurface": "part"
          },
          "advanced": {
            "sentence": "Historians now believe that climate change played a part in the collapse of the ancient kingdom.",
            "translation": "历史学家现在认为，气候变化在那个古王国的崩溃中起了作用。",
            "chunkSurface": "played a part in",
            "headSurface": "part"
          }
        }
      },
      {
        "chunk": "for the most part",
        "cn": "大部分；通常",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "The students were, for the most part, well prepared.",
            "translation": "学生们大多准备得很好。",
            "chunkSurface": "for the most part",
            "headSurface": "part"
          },
          "normal": {
            "sentence": "For the most part, the villagers rely on wells for their water.",
            "translation": "村民们大多依靠水井取水。",
            "chunkSurface": "for the most part",
            "headSurface": "part"
          },
          "advanced": {
            "sentence": "For the most part, the criticism aimed at the new policy has been reasonable rather than hostile.",
            "translation": "总体而言，对新政策的批评是理性的，而非敌意的。",
            "chunkSurface": "for the most part",
            "headSurface": "part"
          }
        }
      }
    ]
  },
  {
    "word": "happen",
    "phonetic": {
      "uk": "/ˈhæpən/",
      "us": "/ˈhæpən/"
    },
    "senses": [
      {
        "pos": "vi.",
        "cn": "发生"
      },
      {
        "pos": "vi.",
        "cn": "碰巧"
      }
    ],
    "chunks": [
      {
        "chunk": "happen to",
        "cn": "碰巧；恰好",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "I happened to meet him at the station.",
            "translation": "我碰巧在车站遇见了他。",
            "chunkSurface": "happened to",
            "headSurface": "happened"
          },
          "normal": {
            "sentence": "If you happen to see her, please tell her about the meeting.",
            "translation": "如果你碰巧见到她，请告诉她会议的事。",
            "chunkSurface": "happen to",
            "headSurface": "happen"
          },
          "advanced": {
            "sentence": "Few people realize that the discovery happened to be made by a student working alone in the lab.",
            "translation": "很少有人知道，这项发现碰巧是由一名独自在实验室工作的学生做出的。",
            "chunkSurface": "happened to",
            "headSurface": "happened"
          }
        }
      },
      {
        "chunk": "as it happens",
        "cn": "碰巧；说来也巧",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "As it happens, I have the key with me.",
            "translation": "碰巧我身上带着钥匙。",
            "chunkSurface": "As it happens",
            "headSurface": "happens"
          },
          "normal": {
            "sentence": "As it happens, the restaurant we chose is closed on Mondays.",
            "translation": "说来也巧，我们选的餐厅周一关门。",
            "chunkSurface": "As it happens",
            "headSurface": "happens"
          },
          "advanced": {
            "sentence": "As it happens, the data collected last year supports the very conclusion the team is now defending.",
            "translation": "碰巧的是，去年收集的数据恰好支持团队现在所主张的结论。",
            "chunkSurface": "As it happens",
            "headSurface": "happens"
          }
        }
      }
    ]
  },
  {
    "word": "fact",
    "phonetic": {
      "uk": "/fækt/",
      "us": "/fækt/"
    },
    "senses": [
      {
        "pos": "n.",
        "cn": "事实；真相"
      }
    ],
    "chunks": [
      {
        "chunk": "in fact",
        "cn": "事实上；其实",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "He looks young, but in fact he is forty.",
            "translation": "他看起来很年轻，其实已经四十岁了。",
            "chunkSurface": "in fact",
            "headSurface": "fact"
          },
          "normal": {
            "sentence": "The plan seems simple; in fact, it requires careful preparation.",
            "translation": "这个计划看似简单，其实需要精心准备。",
            "chunkSurface": "in fact",
            "headSurface": "fact"
          },
          "advanced": {
            "sentence": "The region is often described as peaceful, but in fact it has a long history of conflict.",
            "translation": "这个地区常被描述为和平之地，但实际上它有着漫长的冲突史。",
            "chunkSurface": "in fact",
            "headSurface": "fact"
          }
        }
      },
      {
        "chunk": "as a matter of fact",
        "cn": "事实上；其实",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "As a matter of fact, I have never been there.",
            "translation": "事实上，我从没去过那里。",
            "chunkSurface": "As a matter of fact",
            "headSurface": "fact"
          },
          "normal": {
            "sentence": "As a matter of fact, she had warned us about the problem last week.",
            "translation": "事实上，她上周就提醒过我们这个问题。",
            "chunkSurface": "As a matter of fact",
            "headSurface": "fact"
          },
          "advanced": {
            "sentence": "As a matter of fact, the study found no evidence that the two events were connected.",
            "translation": "事实上，该研究没有发现任何证据表明这两件事有关联。",
            "chunkSurface": "As a matter of fact",
            "headSurface": "fact"
          }
        }
      }
    ]
  },
  {
    "word": "issue",
    "phonetic": {
      "uk": "/ˈɪʃuː/",
      "us": "/ˈɪʃuː/"
    },
    "senses": [
      {
        "pos": "n.",
        "cn": "问题；议题"
      },
      {
        "pos": "vt.",
        "cn": "发布；发行"
      }
    ],
    "chunks": [
      {
        "chunk": "at issue",
        "cn": "争论中的；有待解决的",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "The point at issue is who should pay.",
            "translation": "争论的焦点是谁该付钱。",
            "chunkSurface": "at issue",
            "headSurface": "issue"
          },
          "normal": {
            "sentence": "The question at issue is whether the new rule is fair to everyone.",
            "translation": "争论中的问题是这条新规定对每个人是否公平。",
            "chunkSurface": "at issue",
            "headSurface": "issue"
          },
          "advanced": {
            "sentence": "What is at issue is not the cost of the project but the principle behind it.",
            "translation": "问题的关键不在于项目成本，而在于其背后的原则。",
            "chunkSurface": "at issue",
            "headSurface": "issue"
          }
        }
      },
      {
        "chunk": "take issue with",
        "cn": "对……提出异议",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "I take issue with his conclusion.",
            "translation": "我对他的结论有异议。",
            "chunkSurface": "take issue with",
            "headSurface": "issue"
          },
          "normal": {
            "sentence": "Several experts took issue with the report's main assumption.",
            "translation": "几位专家对这份报告的主要假设提出了异议。",
            "chunkSurface": "took issue with",
            "headSurface": "issue"
          },
          "advanced": {
            "sentence": "She took issue with the claim that technology alone could solve the problem.",
            "translation": "她对单靠技术就能解决问题这一说法提出了异议。",
            "chunkSurface": "took issue with",
            "headSurface": "issue"
          }
        }
      }
    ]
  },
  {
    "word": "line",
    "phonetic": {
      "uk": "/laɪn/",
      "us": "/laɪn/"
    },
    "senses": [
      {
        "pos": "n.",
        "cn": "线；界线"
      },
      {
        "pos": "n.",
        "cn": "队列"
      }
    ],
    "chunks": [
      {
        "chunk": "in line with",
        "cn": "与……一致；符合",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "The decision is in line with the company's rules.",
            "translation": "这个决定符合公司的规定。",
            "chunkSurface": "in line with",
            "headSurface": "line"
          },
          "normal": {
            "sentence": "The new policy is in line with the government's long-term goals.",
            "translation": "新政策与政府的长期目标一致。",
            "chunkSurface": "in line with",
            "headSurface": "line"
          },
          "advanced": {
            "sentence": "The findings are in line with earlier research, which also found no link between the two factors.",
            "translation": "研究结果与早先的研究一致，后者也未发现这两个因素之间存在关联。",
            "chunkSurface": "in line with",
            "headSurface": "line"
          }
        }
      },
      {
        "chunk": "draw the line",
        "cn": "划定界限；拒绝再容忍",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "We must draw the line somewhere.",
            "translation": "我们必须划清界限。",
            "chunkSurface": "draw the line",
            "headSurface": "line"
          },
          "normal": {
            "sentence": "Parents need to draw the line between helping and controlling.",
            "translation": "父母需要在帮助与控制之间划清界限。",
            "chunkSurface": "draw the line",
            "headSurface": "line"
          },
          "advanced": {
            "sentence": "The committee drew the line at spending public money on private events.",
            "translation": "委员会划定了底线，拒绝把公共资金用于私人活动。",
            "chunkSurface": "drew the line",
            "headSurface": "line"
          }
        }
      }
    ]
  },
  {
    "word": "government",
    "phonetic": {
      "uk": "/ˈɡʌvənmənt/",
      "us": "/ˈɡʌvərnmənt/"
    },
    "senses": [
      {
        "pos": "n.",
        "cn": "政府"
      },
      {
        "pos": "n.",
        "cn": "政体"
      }
    ],
    "chunks": [
      {
        "chunk": "form a government",
        "cn": "组建政府",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "The party hopes to form a government.",
            "translation": "该党希望组建政府。",
            "chunkSurface": "form a government",
            "headSurface": "government"
          },
          "normal": {
            "sentence": "After the election, the two parties agreed to form a government together.",
            "translation": "选举后，两党同意共同组建政府。",
            "chunkSurface": "form a government",
            "headSurface": "government"
          },
          "advanced": {
            "sentence": "It took several weeks of negotiation before the coalition managed to form a government.",
            "translation": "经过数周谈判，联合政府才得以组建。",
            "chunkSurface": "form a government",
            "headSurface": "government"
          }
        }
      },
      {
        "chunk": "local government",
        "cn": "地方政府",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "Local government is responsible for the roads.",
            "translation": "地方政府负责道路。",
            "chunkSurface": "Local government",
            "headSurface": "government"
          },
          "normal": {
            "sentence": "Local government has limited control over the city's public transport.",
            "translation": "地方政府对城市公共交通的控制有限。",
            "chunkSurface": "Local government",
            "headSurface": "government"
          },
          "advanced": {
            "sentence": "Decisions made by local government often have a more direct effect on residents than national policy does.",
            "translation": "地方政府做出的决定往往比国家政策对居民的影响更直接。",
            "chunkSurface": "local government",
            "headSurface": "government"
          }
        }
      }
    ]
  },
  {
    "word": "national",
    "phonetic": {
      "uk": "/ˈnæʃnəl/",
      "us": "/ˈnæʃnəl/"
    },
    "senses": [
      {
        "pos": "adj.",
        "cn": "国家的；全国性的"
      },
      {
        "pos": "adj.",
        "cn": "民族的"
      }
    ],
    "chunks": [
      {
        "chunk": "national anthem",
        "cn": "国歌",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "The crowd sang the national anthem.",
            "translation": "人群唱起了国歌。",
            "chunkSurface": "national anthem",
            "headSurface": "national"
          },
          "normal": {
            "sentence": "Before the match, the players stood quietly for the national anthem.",
            "translation": "比赛前，球员们安静地站着听国歌。",
            "chunkSurface": "national anthem",
            "headSurface": "national"
          },
          "advanced": {
            "sentence": "At every international event, the national anthem reminds the players of the country they represent.",
            "translation": "在每一场国际赛事上，国歌都提醒着球员们自己代表的国家。",
            "chunkSurface": "national anthem",
            "headSurface": "national"
          }
        }
      },
      {
        "chunk": "national security",
        "cn": "国家安全",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "The law is meant to protect national security.",
            "translation": "这项法律旨在保护国家安全。",
            "chunkSurface": "national security",
            "headSurface": "national"
          },
          "normal": {
            "sentence": "Officials argued that the new rules were necessary for national security.",
            "translation": "官员们争辩说，新规定对国家安全是必要的。",
            "chunkSurface": "national security",
            "headSurface": "national"
          },
          "advanced": {
            "sentence": "The debate over national security must be balanced against the public's right to know.",
            "translation": "关于国家安全的讨论必须与公众的知情权相平衡。",
            "chunkSurface": "national security",
            "headSurface": "national"
          }
        }
      }
    ]
  },
  {
    "word": "real",
    "phonetic": {
      "uk": "/rɪəl/",
      "us": "/ˈriːəl/"
    },
    "senses": [
      {
        "pos": "adj.",
        "cn": "真实的；真正的"
      },
      {
        "pos": "adj.",
        "cn": "实际的"
      }
    ],
    "chunks": [
      {
        "chunk": "for real",
        "cn": "真的；认真地",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "Is this test for real?",
            "translation": "这次考试是真的吗？",
            "chunkSurface": "for real",
            "headSurface": "real"
          },
          "normal": {
            "sentence": "After years of training, he finally became a doctor for real.",
            "translation": "经过多年训练，他终于真正成为一名医生。",
            "chunkSurface": "for real",
            "headSurface": "real"
          },
          "advanced": {
            "sentence": "The threat of climate change is not a distant problem; it is for real and it is here.",
            "translation": "气候变化的威胁不是遥远的问题；它是真实的，而且已经到来。",
            "chunkSurface": "for real",
            "headSurface": "real"
          }
        }
      },
      {
        "chunk": "real estate",
        "cn": "房地产",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "He works in real estate.",
            "translation": "他从事房地产工作。",
            "chunkSurface": "real estate",
            "headSurface": "real"
          },
          "normal": {
            "sentence": "Real estate prices in the city have doubled in ten years.",
            "translation": "这座城市的房价十年间翻了一番。",
            "chunkSurface": "real estate",
            "headSurface": "real"
          },
          "advanced": {
            "sentence": "Investors turned to real estate when interest rates on savings fell sharply.",
            "translation": "当储蓄利率大幅下降时，投资者转向房地产。",
            "chunkSurface": "real estate",
            "headSurface": "real"
          }
        }
      }
    ]
  },
  {
    "word": "team",
    "phonetic": {
      "uk": "/tiːm/",
      "us": "/tiːm/"
    },
    "senses": [
      {
        "pos": "n.",
        "cn": "队；团队"
      },
      {
        "pos": "v.",
        "cn": "合作；协作"
      }
    ],
    "chunks": [
      {
        "chunk": "team up with",
        "cn": "与……合作",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "Our school teamed up with a local company.",
            "translation": "我们学校与当地一家公司合作。",
            "chunkSurface": "teamed up with",
            "headSurface": "teamed"
          },
          "normal": {
            "sentence": "The researchers teamed up with doctors to test the new treatment.",
            "translation": "研究人员与医生合作测试新疗法。",
            "chunkSurface": "teamed up with",
            "headSurface": "teamed"
          },
          "advanced": {
            "sentence": "Small firms often team up with larger partners to enter international markets.",
            "translation": "小公司常与大伙伴合作进入国际市场。",
            "chunkSurface": "team up with",
            "headSurface": "team"
          }
        }
      },
      {
        "chunk": "team spirit",
        "cn": "团队精神",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "The coach praised the team spirit.",
            "translation": "教练赞扬了团队精神。",
            "chunkSurface": "team spirit",
            "headSurface": "team"
          },
          "normal": {
            "sentence": "Winning is important, but team spirit matters even more.",
            "translation": "赢很重要，但团队精神更重要。",
            "chunkSurface": "team spirit",
            "headSurface": "team"
          },
          "advanced": {
            "sentence": "A strong sense of team spirit can carry a group through the most difficult projects.",
            "translation": "强烈的团队精神能带领团队度过最困难的项目。",
            "chunkSurface": "team spirit",
            "headSurface": "team"
          }
        }
      }
    ]
  },
  {
    "word": "kid",
    "phonetic": {
      "uk": "/kɪd/",
      "us": "/kɪd/"
    },
    "senses": [
      {
        "pos": "n.",
        "cn": "小孩"
      },
      {
        "pos": "v.",
        "cn": "开玩笑；哄骗"
      }
    ],
    "chunks": [
      {
        "chunk": "just kidding",
        "cn": "开玩笑的",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "Relax, I am just kidding.",
            "translation": "放松，我只是开玩笑。",
            "chunkSurface": "just kidding",
            "headSurface": "kidding"
          },
          "normal": {
            "sentence": "I said I would quit, but I was just kidding.",
            "translation": "我说要辞职，只是开玩笑。",
            "chunkSurface": "just kidding",
            "headSurface": "kidding"
          },
          "advanced": {
            "sentence": "When he said the project was finished, everyone laughed because they knew he was just kidding.",
            "translation": "当他说项目完成时，大家都笑了，因为他们知道他在开玩笑。",
            "chunkSurface": "just kidding",
            "headSurface": "kidding"
          }
        }
      },
      {
        "chunk": "kid yourself",
        "cn": "自欺欺人",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "Do not kid yourself.",
            "translation": "别自欺欺人了。",
            "chunkSurface": "kid yourself",
            "headSurface": "kid"
          },
          "normal": {
            "sentence": "You cannot kid yourself into believing that everything is fine.",
            "translation": "你不能自欺欺人地相信一切都好。",
            "chunkSurface": "kid yourself",
            "headSurface": "kid"
          },
          "advanced": {
            "sentence": "Investors who kid themselves about the risks often lose the most money.",
            "translation": "那些在风险上自欺欺人的投资者往往损失最大。",
            "chunkSurface": "kid themselves",
            "headSurface": "kid"
          }
        }
      }
    ]
  },
  {
    "word": "war",
    "phonetic": {
      "uk": "/wɔː/",
      "us": "/wɔːr/"
    },
    "senses": [
      {
        "pos": "n.",
        "cn": "战争"
      },
      {
        "pos": "n.",
        "cn": "斗争"
      }
    ],
    "chunks": [
      {
        "chunk": "at war",
        "cn": "处于战争状态",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "The two countries were at war.",
            "translation": "这两个国家处于战争状态。",
            "chunkSurface": "at war",
            "headSurface": "war"
          },
          "normal": {
            "sentence": "For years, the country was at war with its neighbor.",
            "translation": "多年来，这个国家与邻国处于战争状态。",
            "chunkSurface": "at war",
            "headSurface": "war"
          },
          "advanced": {
            "sentence": "A society that remains at war for a generation struggles to rebuild trust at home.",
            "translation": "一个持续一代人处于战争状态的社会，很难重建国内的信任。",
            "chunkSurface": "at war",
            "headSurface": "war"
          }
        }
      },
      {
        "chunk": "declare war on",
        "cn": "向……宣战",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "The king declared war on the rebels.",
            "translation": "国王向叛军宣战。",
            "chunkSurface": "declared war on",
            "headSurface": "war"
          },
          "normal": {
            "sentence": "The government declared war on corruption after the scandal.",
            "translation": "丑闻发生后，政府向腐败宣战。",
            "chunkSurface": "declared war on",
            "headSurface": "war"
          },
          "advanced": {
            "sentence": "Some critics argue that the country declared war on drugs without providing enough treatment.",
            "translation": "一些批评者认为，这个国家在没有提供足够治疗的情况下就向毒品宣战。",
            "chunkSurface": "declared war on",
            "headSurface": "war"
          }
        }
      }
    ]
  },
  {
    "word": "offer",
    "phonetic": {
      "uk": "/ˈɒfə/",
      "us": "/ˈɔːfər/"
    },
    "senses": [
      {
        "pos": "n.",
        "cn": "提议；报价"
      },
      {
        "pos": "v.",
        "cn": "提供；主动提出"
      }
    ],
    "chunks": [
      {
        "chunk": "offer to",
        "cn": "主动提出（做某事）",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "She offered to help me.",
            "translation": "她主动提出帮我。",
            "chunkSurface": "offered to",
            "headSurface": "offered"
          },
          "normal": {
            "sentence": "He offered to drive us to the airport.",
            "translation": "他主动提出开车送我们去机场。",
            "chunkSurface": "offered to",
            "headSurface": "offered"
          },
          "advanced": {
            "sentence": "Several volunteers offered to take the children to the museum on Saturday.",
            "translation": "几名志愿者主动提出周六带孩子们去博物馆。",
            "chunkSurface": "offered to",
            "headSurface": "offered"
          }
        }
      },
      {
        "chunk": "on offer",
        "cn": "在出售；可提供",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "The store has many books on offer.",
            "translation": "这家商店有很多书在打折出售。",
            "chunkSurface": "on offer",
            "headSurface": "offer"
          },
          "normal": {
            "sentence": "There are several courses on offer at the community center.",
            "translation": "社区中心开设了几门课程。",
            "chunkSurface": "on offer",
            "headSurface": "offer"
          },
          "advanced": {
            "sentence": "The jobs on offer are well paid but require long hours and frequent travel.",
            "translation": "这些招聘职位薪水不错，但需要长时间工作和频繁出差。",
            "chunkSurface": "on offer",
            "headSurface": "offer"
          }
        }
      }
    ]
  },
  {
    "word": "voice",
    "phonetic": {
      "uk": "/vɒis/",
      "us": "/vɒis/"
    },
    "senses": [
      {
        "pos": "n.",
        "cn": "声音；嗓音；发言权"
      },
      {
        "pos": "vt.",
        "cn": "表达"
      }
    ],
    "chunks": [
      {
        "chunk": "raise your voice",
        "cn": "提高嗓门",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "Do not raise your voice here.",
            "translation": "不要在这里提高嗓门。",
            "chunkSurface": "raise your voice",
            "headSurface": "voice"
          },
          "normal": {
            "sentence": "Please do not raise your voice just because you disagree with me.",
            "translation": "请不要仅仅因为你不同意我就提高嗓门。",
            "chunkSurface": "raise your voice",
            "headSurface": "voice"
          },
          "advanced": {
            "sentence": "The teacher never raises her voice, yet the whole class becomes completely quiet as soon as she begins to speak.",
            "translation": "这位老师从不提高嗓门，但她一开始说话，全班就变得十分安静。",
            "chunkSurface": "raises her voice",
            "headSurface": "voice"
          }
        }
      },
      {
        "chunk": "in a low voice",
        "cn": "低声地",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "She speaks in a low voice.",
            "translation": "她低声说话。",
            "chunkSurface": "in a low voice",
            "headSurface": "voice"
          },
          "normal": {
            "sentence": "She tells the story in a low voice, as if it were a secret.",
            "translation": "她低声讲述这个故事，仿佛那是一个秘密。",
            "chunkSurface": "in a low voice",
            "headSurface": "voice"
          },
          "advanced": {
            "sentence": "The witness answered in a low voice that was almost impossible to hear above the steady noise of the crowd.",
            "translation": "证人的回答声音很低，几乎无法在人群持续不断的嘈杂声中听清。",
            "chunkSurface": "in a low voice",
            "headSurface": "voice"
          }
        }
      }
    ]
  },
  {
    "word": "quality",
    "phonetic": {
      "uk": "/ˈkwɒləti/",
      "us": "/ˈkwɑːləti/"
    },
    "senses": [
      {
        "pos": "n.",
        "cn": "质量；品质"
      },
      {
        "pos": "adj.",
        "cn": "优质的"
      }
    ],
    "chunks": [
      {
        "chunk": "high quality",
        "cn": "高质量",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "The school offers high quality teaching.",
            "translation": "这所学校提供高质量的教学。",
            "chunkSurface": "high quality",
            "headSurface": "quality"
          },
          "normal": {
            "sentence": "Customers are willing to pay more for high quality food that is produced locally.",
            "translation": "顾客愿意为本地生产的高质量食品多付钱。",
            "chunkSurface": "high quality",
            "headSurface": "quality"
          },
          "advanced": {
            "sentence": "High quality public services, from schools to hospitals, depend on workers who feel truly respected, well trained and fairly paid.",
            "translation": "从学校到医院，高质量的公共服务依赖于感到被尊重、受过良好培训且薪酬公平的工作人员。",
            "chunkSurface": "high quality",
            "headSurface": "quality"
          }
        }
      },
      {
        "chunk": "quality of life",
        "cn": "生活质量",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "Parks improve the quality of life.",
            "translation": "公园改善了生活质量。",
            "chunkSurface": "quality of life",
            "headSurface": "quality"
          },
          "normal": {
            "sentence": "Green spaces improve the quality of life in crowded cities more than many people expect.",
            "translation": "绿色空间对拥挤城市生活质量的改善超出许多人的预期。",
            "chunkSurface": "quality of life",
            "headSurface": "quality"
          },
          "advanced": {
            "sentence": "Measuring the quality of life by income alone hides the value of clean air, safe streets and time spent with family.",
            "translation": "仅用收入衡量生活质量，会掩盖清洁空气、安全街道以及与家人共度时光的价值。",
            "chunkSurface": "quality of life",
            "headSurface": "quality"
          }
        }
      }
    ]
  },
  {
    "word": "yield",
    "phonetic": {
      "uk": "/jiːld/",
      "us": "/jiːld/"
    },
    "senses": [
      {
        "pos": "vt.",
        "cn": "产生；让出"
      },
      {
        "pos": "vi.",
        "cn": "屈服；让步"
      },
      {
        "pos": "n.",
        "cn": "产量"
      }
    ],
    "chunks": [
      {
        "chunk": "yield to",
        "cn": "屈服于；向…让步",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "He refused to yield to pressure.",
            "translation": "他拒绝向压力屈服。",
            "chunkSurface": "yield to",
            "headSurface": "yield"
          },
          "normal": {
            "sentence": "The government finally yielded to public pressure and changed the unpopular policy.",
            "translation": "政府最终屈服于公众压力，修改了那项不得人心的政策。",
            "chunkSurface": "yielded to",
            "headSurface": "yielded"
          },
          "advanced": {
            "sentence": "For years the small farmers refused to yield to the power of the supermarket chains, and their stubbornness eventually won them a fairer price.",
            "translation": "多年来，这些小农户拒绝向连锁超市的力量低头，而他们的坚持最终为他们赢得了更公平的价格。",
            "chunkSurface": "yield to",
            "headSurface": "yield"
          }
        }
      },
      {
        "chunk": "yield results",
        "cn": "产生结果；见效",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "The experiment yielded results beyond our expectations.",
            "translation": "这个实验产生了超出我们预期的结果。",
            "chunkSurface": "yielded results",
            "headSurface": "yielded"
          },
          "normal": {
            "sentence": "The campaign yielded results only after the team had spent months building trust in the community.",
            "translation": "这场活动直到团队花了几个月在社区建立信任之后才见成效。",
            "chunkSurface": "yielded results",
            "headSurface": "yielded"
          },
          "advanced": {
            "sentence": "Investment in basic research rarely yields results within a single budget cycle, which is why governments that think only in short terms tend to neglect it.",
            "translation": "对基础研究的投入很少能在单个预算周期内产出成果，这正是只看短期的政府往往忽视它的原因。",
            "chunkSurface": "yields results",
            "headSurface": "yields"
          }
        }
      }
    ]
  },
  {
    "word": "undermine",
    "phonetic": {
      "uk": "/ˌʌndəˈmaɪn/",
      "us": "/ˌʌndərˈmaɪn/"
    },
    "senses": [
      {
        "pos": "vt.",
        "cn": "削弱；逐渐破坏"
      }
    ],
    "chunks": [
      {
        "chunk": "undermine confidence in",
        "cn": "削弱对…的信心",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "The scandal undermined confidence in the bank.",
            "translation": "这起丑闻削弱了人们对这家银行的信心。",
            "chunkSurface": "undermined confidence in",
            "headSurface": "undermined"
          },
          "normal": {
            "sentence": "A series of delays has undermined confidence in the city's transport system.",
            "translation": "一连串的延误削弱了人们对城市交通系统的信心。",
            "chunkSurface": "undermined confidence in",
            "headSurface": "undermined"
          },
          "advanced": {
            "sentence": "When officials deny problems that everyone can see, they undermine confidence in the very institutions they are trying to protect.",
            "translation": "当官员否认人人都看得见的问题时，他们恰恰在削弱自己想要保护的那些机构的公信力。",
            "chunkSurface": "undermine confidence in",
            "headSurface": "undermine"
          }
        }
      },
      {
        "chunk": "undermine the authority of",
        "cn": "削弱…的权威",
        "core": false,
        "examples": {
          "simple": {
            "sentence": "Constant criticism undermined the authority of the head teacher.",
            "translation": "不断的批评削弱了校长的权威。",
            "chunkSurface": "undermined the authority of",
            "headSurface": "undermined"
          },
          "normal": {
            "sentence": "Public arguments among senior judges can undermine the authority of the court.",
            "translation": "高级法官之间的公开争论会削弱法院的权威。",
            "chunkSurface": "undermine the authority of",
            "headSurface": "undermine"
          },
          "advanced": {
            "sentence": "Every time a parent makes a promise and breaks it, they quietly undermine the authority of every rule they later try to enforce.",
            "translation": "每当父母许下承诺又食言，他们就在悄悄削弱自己日后想要执行的每一条规矩的权威。",
            "chunkSurface": "undermine the authority of",
            "headSurface": "undermine"
          }
        }
      }
    ]
  },
  {
    "word": "justify",
    "phonetic": {
      "uk": "/ˈdʒʌstɪfaɪ/",
      "us": "/ˈdʒʌstɪfaɪ/"
    },
    "senses": [
      {
        "pos": "vt.",
        "cn": "证明…正当；为…辩护"
      }
    ],
    "chunks": [
      {
        "chunk": "be justified in doing",
        "cn": "有理由做…；做…是正当的",
        "core": true,
        "examples": {
          "simple": {
            "sentence": "She felt justified in asking for help.",
            "translation": "她觉得自己有理由寻求帮助。",
            "chunkSurface": "justified in asking",
            "headSurface": "justified"
          },
          "normal": {
            "sentence": "The council was justified in refusing the plan, given the traffic it would create.",
            "translation": "考虑到该方案会带来的交通压力，委员会拒绝它是正当的。",
            "chunkSurface": "justified in refusing",
            "headSurface": "justified"
          },
          "advanced": {
            "sentence": "A doctor may be justified in withholding a diagnosis from a patient who is too ill to understand it, though the decision is never easy.",
            "translation": "对于病重到无法理解的病人，医生隐瞒诊断或许是有理由的，尽管这样的决定从来都不轻松。",
            "chunkSurface": "justified in withholding",
            "headSurface": "justified"
          }
        }
      }
    ]
  },
];
