// @opendocsg/pdf2md 0.4.0 � MIT License
// \0rolldown/runtime.js
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __commonJSMin = (cb, mod) => () => (mod || (cb((mod = { exports: {} }).exports, mod, mod.exports), cb = null), mod.exports);
var __copyProps = (to, from, except, desc) => {
	if (from && typeof from === "object" || typeof from === "function") {
		for (var keys = __getOwnPropNames(from), i = 0, n = keys.length, key; i < n; i++) {
			key = keys[i];
			if (!__hasOwnProp.call(to, key) && key !== except) {
				__defProp(to, key, {
					get: ((k) => from[k]).bind(null, key),
					enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable
				});
			}
		}
	}
	return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(isNodeMode || !mod || !mod.__esModule || !__hasOwnProp.call(mod, "default") ? __defProp(target, "default", {
	value: mod,
	enumerable: true
}) : target, mod));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/Transformation.js
var require_Transformation = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = class Transformation {
		constructor(name, itemType) {
			if (this.constructor === Transformation) throw new TypeError("Can not construct abstract class.");
			if (this.transform === Transformation.prototype.transform) throw new TypeError("Please implement abstract method 'transform()'.");
			this.name = name;
			this.itemType = itemType;
		}
		transform(parseResult) {
			throw new TypeError("Do not call abstract method foo from child.");
		}
		completeTransform(parseResult) {
			parseResult.messages = [];
			return parseResult;
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/PageItem.js
var require_PageItem = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = class PageItem {
		constructor(options) {
			if (this.constructor === PageItem) throw new TypeError("Can not construct abstract class.");
			this.type = options.type;
			this.annotation = options.annotation;
			this.parsedElements = options.parsedElements;
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/TextItem.js
var require_TextItem = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const PageItem = require_PageItem();
	module.exports = class TextItem extends PageItem {
		constructor(options) {
			super(options);
			this.x = options.x;
			this.y = options.y;
			this.width = options.width;
			this.height = options.height;
			this.text = options.text;
			this.font = options.font;
			this.lineFormat = options.lineFormat;
			this.unopenedFormat = options.unopenedFormat;
			this.unclosedFormat = options.unclosedFormat;
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/Annotation.js
var require_Annotation = /* @__PURE__ */ __commonJSMin(((exports) => {
	var Annotation = class {
		constructor(options) {
			this.category = options.category;
			this.color = options.color;
		}
	};
	exports.default = Annotation;
	exports.ADDED_ANNOTATION = new Annotation({
		category: "Added",
		color: "green"
	});
	exports.REMOVED_ANNOTATION = new Annotation({
		category: "Removed",
		color: "red"
	});
	exports.UNCHANGED_ANNOTATION = new Annotation({
		category: "Unchanged",
		color: "brown"
	});
	exports.DETECTED_ANNOTATION = new Annotation({
		category: "Detected",
		color: "green"
	});
	exports.MODIFIED_ANNOTATION = new Annotation({
		category: "Modified",
		color: "green"
	});
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/ToTextItemTransformation.js
var require_ToTextItemTransformation = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const Transformation = require_Transformation();
	const TextItem = require_TextItem();
	const { REMOVED_ANNOTATION } = require_Annotation();
	module.exports = class ToTextItemTransformation extends Transformation {
		constructor(name) {
			super(name, TextItem.name);
			if (this.constructor === ToTextItemTransformation) throw new TypeError("Can not construct abstract class.");
		}
		completeTransform(parseResult) {
			parseResult.messages = [];
			parseResult.pages.forEach((page) => {
				page.items = page.items.filter((item) => !item.annotation || item.annotation !== REMOVED_ANNOTATION);
				page.items.forEach((item) => item.annotation = null);
			});
			return parseResult;
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/ParseResult.js
var require_ParseResult = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = class ParseResult {
		constructor(options) {
			this.pages = options.pages;
			this.globals = options.globals;
			this.messages = options.messages;
		}
	};
}));

// ../quiver-aqg-bench/node_modules/enumify/lib/enumify.js
var require_enumify = /* @__PURE__ */ __commonJSMin(((exports) => {
	var _typeof = typeof Symbol === "function" && typeof Symbol.iterator === "symbol" ? function(obj) {
		return typeof obj;
	} : function(obj) {
		return obj && typeof Symbol === "function" && obj.constructor === Symbol ? "symbol" : typeof obj;
	};
	var _createClass = function() {
		function defineProperties(target, props) {
			for (var i = 0; i < props.length; i++) {
				var descriptor = props[i];
				descriptor.enumerable = descriptor.enumerable || false;
				descriptor.configurable = true;
				if ("value" in descriptor) descriptor.writable = true;
				Object.defineProperty(target, descriptor.key, descriptor);
			}
		}
		return function(Constructor, protoProps, staticProps) {
			if (protoProps) defineProperties(Constructor.prototype, protoProps);
			if (staticProps) defineProperties(Constructor, staticProps);
			return Constructor;
		};
	}();
	Object.defineProperty(exports, "__esModule", { value: true });
	exports.copyProperties = copyProperties;
	function _classCallCheck(instance, Constructor) {
		if (!(instance instanceof Constructor)) throw new TypeError("Cannot call a class as a function");
	}
	var INITIALIZED = Symbol();
	exports.Enum = function() {
		/**
		* `initEnum()` closes the class. Then calling this constructor
		* throws an exception.
		* 
		* If your subclass has a constructor then you can control
		* what properties are added to `this` via the argument you
		* pass to `super()`. No arguments are fine, too.
		*/
		function Enum() {
			var instanceProperties = arguments.length <= 0 || arguments[0] === void 0 ? void 0 : arguments[0];
			_classCallCheck(this, Enum);
			if ({}.hasOwnProperty.call(this.constructor, INITIALIZED)) throw new Error("Enum classes can’t be instantiated");
			if ((typeof instanceProperties === "undefined" ? "undefined" : _typeof(instanceProperties)) === "object" && instanceProperties !== null) copyProperties(this, instanceProperties);
		}
		/**
		* Set up the enum, close the class.
		* 
		* @param arg Either an object whose properties provide the names
		* and values (which must be mutable objects) of the enum constants.
		* Or an Array whose elements are used as the names of the enum constants
		* The values are create by instantiating the current class.
		*/
		_createClass(Enum, [{
			key: "toString",
			/**
			* Default `toString()` method for enum constant.
			*/
			value: function toString() {
				return this.constructor.name + "." + this.name;
			}
		}], [
			{
				key: "initEnum",
				value: function initEnum(arg) {
					Object.defineProperty(this, "enumValues", {
						value: [],
						configurable: false,
						writable: false,
						enumerable: true
					});
					if (Array.isArray(arg)) this._enumValuesFromArray(arg);
					else this._enumValuesFromObject(arg);
					Object.freeze(this.enumValues);
					this[INITIALIZED] = true;
					return this;
				}
			},
			{
				key: "_enumValuesFromArray",
				value: function _enumValuesFromArray(arr) {
					var _iteratorNormalCompletion = true;
					var _didIteratorError = false;
					var _iteratorError = void 0;
					try {
						for (var _iterator = arr[Symbol.iterator](), _step; !(_iteratorNormalCompletion = (_step = _iterator.next()).done); _iteratorNormalCompletion = true) {
							var key = _step.value;
							this._pushEnumValue(new this(), key);
						}
					} catch (err) {
						_didIteratorError = true;
						_iteratorError = err;
					} finally {
						try {
							if (!_iteratorNormalCompletion && _iterator.return) _iterator.return();
						} finally {
							if (_didIteratorError) throw _iteratorError;
						}
					}
				}
			},
			{
				key: "_enumValuesFromObject",
				value: function _enumValuesFromObject(obj) {
					var _iteratorNormalCompletion2 = true;
					var _didIteratorError2 = false;
					var _iteratorError2 = void 0;
					try {
						for (var _iterator2 = Object.keys(obj)[Symbol.iterator](), _step2; !(_iteratorNormalCompletion2 = (_step2 = _iterator2.next()).done); _iteratorNormalCompletion2 = true) {
							var key = _step2.value;
							var value = new this(obj[key]);
							this._pushEnumValue(value, key);
						}
					} catch (err) {
						_didIteratorError2 = true;
						_iteratorError2 = err;
					} finally {
						try {
							if (!_iteratorNormalCompletion2 && _iterator2.return) _iterator2.return();
						} finally {
							if (_didIteratorError2) throw _iteratorError2;
						}
					}
				}
			},
			{
				key: "_pushEnumValue",
				value: function _pushEnumValue(enumValue, name) {
					enumValue.name = name;
					enumValue.ordinal = this.enumValues.length;
					Object.defineProperty(this, name, {
						value: enumValue,
						configurable: false,
						writable: false,
						enumerable: true
					});
					this.enumValues.push(enumValue);
				}
			},
			{
				key: "enumValueOf",
				value: function enumValueOf(name) {
					return this.enumValues.find(function(x) {
						return x.name === name;
					});
				}
			},
			{
				key: Symbol.iterator,
				value: function value() {
					return this.enumValues[Symbol.iterator]();
				}
			}
		]);
		return Enum;
	}();
	function copyProperties(target, source) {
		var _iteratorNormalCompletion3 = true;
		var _didIteratorError3 = false;
		var _iteratorError3 = void 0;
		try {
			for (var _iterator3 = Object.getOwnPropertyNames(source)[Symbol.iterator](), _step3; !(_iteratorNormalCompletion3 = (_step3 = _iterator3.next()).done); _iteratorNormalCompletion3 = true) {
				var key = _step3.value;
				var desc = Object.getOwnPropertyDescriptor(source, key);
				Object.defineProperty(target, key, desc);
			}
		} catch (err) {
			_didIteratorError3 = true;
			_iteratorError3 = err;
		} finally {
			try {
				if (!_iteratorNormalCompletion3 && _iterator3.return) _iterator3.return();
			} finally {
				if (_didIteratorError3) throw _iteratorError3;
			}
		}
		return target;
	}
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/markdown/WordFormat.js
var require_WordFormat = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const { Enum } = require_enumify();
	var WordFormat = class extends Enum {};
	module.exports = WordFormat;
	WordFormat.initEnum({
		BOLD: {
			startSymbol: "**",
			endSymbol: "**"
		},
		OBLIQUE: {
			startSymbol: "_",
			endSymbol: "_"
		},
		BOLD_OBLIQUE: {
			startSymbol: "**_",
			endSymbol: "_**"
		}
	});
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/text-item/CalculateGlobalStats.js
var require_CalculateGlobalStats = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const ToTextItemTransformation = require_ToTextItemTransformation();
	const ParseResult = require_ParseResult();
	const WordFormat = require_WordFormat();
	module.exports = class CalculateGlobalStats extends ToTextItemTransformation {
		constructor(fontMap) {
			super("$1");
			this.fontMap = fontMap;
		}
		transform(parseResult) {
			const heightToOccurrence = {};
			const fontToOccurrence = {};
			var maxHeight = 0;
			var maxHeightFont;
			parseResult.pages.forEach((page) => {
				page.items.forEach((item) => {
					if (!item.height) return;
					heightToOccurrence[item.height] = heightToOccurrence[item.height] ? heightToOccurrence[item.height] + 1 : 1;
					fontToOccurrence[item.font] = fontToOccurrence[item.font] ? fontToOccurrence[item.font] + 1 : 1;
					if (item.height > maxHeight) {
						maxHeight = item.height;
						maxHeightFont = item.font;
					}
				});
			});
			const mostUsedHeight = parseInt(getMostUsedKey(heightToOccurrence));
			const mostUsedFont = getMostUsedKey(fontToOccurrence);
			const distanceToOccurrence = {};
			parseResult.pages.forEach((page) => {
				var lastItemOfMostUsedHeight;
				page.items.forEach((item) => {
					if (item.height === mostUsedHeight && item.text.trim().length > 0) {
						if (lastItemOfMostUsedHeight && item.y !== lastItemOfMostUsedHeight.y) {
							const distance = lastItemOfMostUsedHeight.y - item.y;
							if (distance > 0) distanceToOccurrence[distance] = distanceToOccurrence[distance] ? distanceToOccurrence[distance] + 1 : 1;
						}
						lastItemOfMostUsedHeight = item;
					} else lastItemOfMostUsedHeight = null;
				});
			});
			const mostUsedDistance = parseInt(getMostUsedKey(distanceToOccurrence));
			const fontIdToName = [];
			const fontToFormats = /* @__PURE__ */ new Map();
			this.fontMap.forEach(function(value, key) {
				fontIdToName.push(key + " = " + value.name);
				const fontName = (value.name || "").toLowerCase();
				const bold = fontName ? fontName.includes("bold") : value.bold === true;
				const italic = fontName ? fontName.includes("oblique") || fontName.includes("italic") : value.italic === true;
				var format;
				if (key === mostUsedFont) format = null;
				else if (bold && italic) format = WordFormat.BOLD_OBLIQUE;
				else if (bold) format = WordFormat.BOLD;
				else if (italic) format = WordFormat.OBLIQUE;
				else if (fontName === maxHeightFont) format = WordFormat.BOLD;
				if (format) fontToFormats.set(key, format.name);
			});
			fontIdToName.sort();
			const newPages = parseResult.pages.map((page) => {
				return {
					...page,
					items: page.items.map((textItem) => ({ ...textItem }))
				};
			});
			return new ParseResult({
				...parseResult,
				pages: newPages,
				globals: {
					mostUsedHeight,
					mostUsedFont,
					mostUsedDistance,
					maxHeight,
					maxHeightFont,
					fontToFormats
				},
				messages: [
					"Items per height: " + JSON.stringify(heightToOccurrence),
					"Items per font: " + JSON.stringify(fontToOccurrence),
					"Items per distance: " + JSON.stringify(distanceToOccurrence),
					"Fonts:" + JSON.stringify(fontIdToName)
				]
			});
		}
	};
	function getMostUsedKey(keyToOccurrence) {
		var maxOccurence = 0;
		var maxKey;
		Object.keys(keyToOccurrence).map((element) => {
			if (!maxKey || keyToOccurrence[element] > maxOccurence) {
				maxOccurence = keyToOccurrence[element];
				maxKey = element;
			}
		});
		return maxKey;
	}
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/Word.js
var require_Word = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = class Word {
		constructor(options) {
			this.string = options.string;
			this.type = options.type;
			this.format = options.format;
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/LineItem.js
var require_LineItem = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const PageItem = require_PageItem();
	const Word = require_Word();
	module.exports = class LineItem extends PageItem {
		constructor(options) {
			super(options);
			this.x = options.x;
			this.y = options.y;
			this.width = options.width;
			this.height = options.height;
			this.words = options.words || [];
			if (options.text && !options.words) this.words = options.text.split(" ").filter((string) => string.trim().length > 0).map((wordAsString) => new Word({ string: wordAsString }));
		}
		text() {
			return this.wordStrings().join(" ");
		}
		wordStrings() {
			return this.words.map((word) => word.string);
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/ToLineItemTransformation.js
var require_ToLineItemTransformation = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const Transformation = require_Transformation();
	const LineItem = require_LineItem();
	const { REMOVED_ANNOTATION } = require_Annotation();
	module.exports = class ToLineItemTransformation extends Transformation {
		constructor(name) {
			super(name, LineItem.name);
			if (this.constructor === ToLineItemTransformation) throw new TypeError("Can not construct abstract class.");
		}
		completeTransform(parseResult) {
			parseResult.messages = [];
			parseResult.pages.forEach((page) => {
				page.items = page.items.filter((item) => !item.annotation || item.annotation !== REMOVED_ANNOTATION);
				page.items.forEach((item) => item.annotation = null);
			});
			return parseResult;
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/util/page-item-functions.js
var require_page_item_functions = /* @__PURE__ */ __commonJSMin(((exports) => {
	exports.minXFromBlocks = function minXFromBlocks(blocks) {
		var minX = 999;
		blocks.forEach((block) => {
			block.items.forEach((item) => {
				minX = Math.min(minX, item.x);
			});
		});
		if (minX === 999) return null;
		return minX;
	};
	exports.minXFromPageItems = function minXFromPageItems(items) {
		var minX = 999;
		items.forEach((item) => {
			minX = Math.min(minX, item.x);
		});
		if (minX === 999) return null;
		return minX;
	};
	exports.sortByX = function sortByX(items) {
		items.sort((a, b) => a.x - b.x);
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/TextItemLineGrouper.js
var require_TextItemLineGrouper = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const { sortByX } = require_page_item_functions();
	module.exports = class TextItemLineGrouper {
		constructor(options) {
			this.mostUsedDistance = options.mostUsedDistance || 12;
		}
		group(textItems) {
			const lines = [];
			var currentLine = [];
			textItems.forEach((item) => {
				if (currentLine.length > 0 && Math.abs(currentLine[0].y - item.y) >= this.mostUsedDistance / 2) {
					lines.push(currentLine);
					currentLine = [];
				}
				currentLine.push(item);
			});
			lines.push(currentLine);
			lines.forEach((textItems) => {
				sortByX(textItems);
			});
			return lines;
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/markdown/WordType.js
var require_WordType = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const { Enum } = require_enumify();
	var WordType = class extends Enum {};
	module.exports = WordType;
	WordType.initEnum({
		LINK: { toText(string) {
			return `[${string}](${string})`;
		} },
		FOOTNOTE_LINK: {
			attachWithoutWhitespace: true,
			plainTextFormat: true,
			toText(string) {
				return `^${string}`;
			}
		},
		FOOTNOTE: { toText(string) {
			return `(^${string})`;
		} }
	});
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/StashingStream.js
var require_StashingStream = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = class StashingStream {
		constructor() {
			if (this.constructor === StashingStream) throw new TypeError("Can not construct abstract class.");
			this.results = [];
			this.stash = [];
		}
		consumeAll(items) {
			items.forEach((item) => this.consume(item));
		}
		consume(item) {
			if (this.shouldStash(item)) {
				if (!this.matchesStash(item)) this.flushStash();
				this.pushOnStash(item);
			} else {
				if (this.stash.length > 0) this.flushStash();
				this.results.push(item);
			}
		}
		pushOnStash(item) {
			this.onPushOnStash(item);
			this.stash.push(item);
		}
		complete() {
			if (this.stash.length > 0) this.flushStash();
			return this.results;
		}
		matchesStash(item) {
			if (this.stash.length === 0) return true;
			const lastItem = this.stash[this.stash.length - 1];
			return this.doMatchesStash(lastItem, item);
		}
		flushStash() {
			if (this.stash.length > 0) {
				this.doFlushStash(this.stash, this.results);
				this.stash = [];
			}
		}
		onPushOnStash(item) {}
		shouldStash(item) {
			throw new TypeError(" Do not call abstract method foo from child." + item);
		}
		doMatchesStash(lastItem, item) {
			throw new TypeError(" Do not call abstract method foo from child." + lastItem + item);
		}
		doFlushStash(stash, results) {
			throw new TypeError(" Do not call abstract method foo from child." + stash + results);
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/ParsedElements.js
var require_ParsedElements = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = class ParsedElements {
		constructor(options) {
			this.footnoteLinks = options.footnoteLinks || [];
			this.footnotes = options.footnotes || [];
			this.containLinks = options.containLinks;
			this.formattedWords = options.formattedWords;
		}
		add(parsedElements) {
			this.footnoteLinks = this.footnoteLinks.concat(parsedElements.footnoteLinks);
			this.footnotes = this.footnotes.concat(parsedElements.footnotes);
			this.containLinks = this.containLinks || parsedElements.containLinks;
			this.formattedWords += parsedElements.formattedWords;
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/util/string-functions.js
var require_string_functions = /* @__PURE__ */ __commonJSMin(((exports) => {
	const MIN_DIGIT_CHAR_CODE = 48;
	const MAX_DIGIT_CHAR_CODE = 57;
	const WHITESPACE_CHAR_CODE = 32;
	const TAB_CHAR_CODE = 9;
	const DOT_CHAR_CODE = 46;
	exports.removeLeadingWhitespaces = function removeLeadingWhitespaces(string) {
		while (string.charCodeAt(0) === WHITESPACE_CHAR_CODE) string = string.substring(1, string.length);
		return string;
	};
	exports.removeTrailingWhitespaces = function removeTrailingWhitespaces(string) {
		while (string.charCodeAt(string.length - 1) === WHITESPACE_CHAR_CODE) string = string.substring(0, string.length - 1);
		return string;
	};
	exports.isDigit = function isDigit(charCode) {
		return charCode >= MIN_DIGIT_CHAR_CODE && charCode <= MAX_DIGIT_CHAR_CODE;
	};
	exports.isNumber = function isNumber(string) {
		for (var i = 0; i < string.length; i++) {
			const charCode = string.charCodeAt(i);
			if (!exports.isDigit(charCode)) return false;
		}
		return true;
	};
	exports.hasOnly = function hasOnly(string, char) {
		const charCode = char.charCodeAt(0);
		for (var i = 0; i < string.length; i++) if (string.charCodeAt(i) !== charCode) return false;
		return true;
	};
	exports.hasUpperCaseCharacterInMiddleOfWord = function hasUpperCaseCharacterInMiddleOfWord(text) {
		var beginningOfWord = true;
		for (var i = 0; i < text.length; i++) {
			const character = text.charAt(i);
			if (character === " ") beginningOfWord = true;
			else {
				if (!beginningOfWord && isNaN(character * 1) && character === character.toUpperCase() && character.toUpperCase() !== character.toLowerCase()) return true;
				beginningOfWord = false;
			}
		}
		return false;
	};
	exports.normalizedCharCodeArray = function normalizedCharCodeArray(string) {
		string = string.toUpperCase();
		return exports.charCodeArray(string).filter((charCode) => charCode !== WHITESPACE_CHAR_CODE && charCode !== TAB_CHAR_CODE && charCode !== DOT_CHAR_CODE);
	};
	exports.charCodeArray = function charCodeArray(string) {
		const charCodes = [];
		for (var i = 0; i < string.length; i++) charCodes.push(string.charCodeAt(i));
		return charCodes;
	};
	exports.prefixAfterWhitespace = function prefixAfterWhitespace(prefix, string) {
		if (string.charCodeAt(0) === WHITESPACE_CHAR_CODE) {
			string = exports.removeLeadingWhitespaces(string);
			return " " + prefix + string;
		} else return prefix + string;
	};
	exports.suffixBeforeWhitespace = function suffixBeforeWhitespace(string, suffix) {
		if (string.charCodeAt(string.length - 1) === WHITESPACE_CHAR_CODE) {
			string = exports.removeTrailingWhitespaces(string);
			return string + suffix + " ";
		} else return string + suffix;
	};
	exports.isListItemCharacter = function isListItemCharacter(string) {
		if (string.length > 1) return false;
		const char = string.charAt(0);
		return char === "-" || char === "•" || char === "–";
	};
	exports.isListItem = function isListItem(string) {
		return /^[\s]*[-•–][\s].*$/g.test(string);
	};
	exports.isNumberedListItem = function isNumberedListItem(string) {
		return /^[\s]*[\d]*[.][\s].*$/g.test(string);
	};
	exports.wordMatch = function wordMatch(string1, string2) {
		const words1 = new Set(string1.toUpperCase().split(" "));
		const words2 = new Set(string2.toUpperCase().split(" "));
		return new Set([...words1].filter((x) => words2.has(x))).size / Math.max(words1.size, words2.size);
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/LineConverter.js
var require_LineConverter = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const TextItem = require_TextItem();
	const Word = require_Word();
	const WordType = require_WordType();
	const WordFormat = require_WordFormat();
	const LineItem = require_LineItem();
	const StashingStream = require_StashingStream();
	const ParsedElements = require_ParsedElements();
	const { isNumber, isListItemCharacter } = require_string_functions();
	const { sortByX } = require_page_item_functions();
	module.exports = class LineConverter {
		constructor(fontToFormats) {
			this.fontToFormats = fontToFormats;
		}
		compact(textItems) {
			sortByX(textItems);
			const wordStream = new WordDetectionStream(this.fontToFormats);
			wordStream.consumeAll(textItems.map((item) => new TextItem({ ...item })));
			const words = wordStream.complete();
			var maxHeight = 0;
			var widthSum = 0;
			textItems.forEach((item) => {
				maxHeight = Math.max(maxHeight, item.height);
				widthSum += item.width;
			});
			return new LineItem({
				x: textItems[0].x,
				y: textItems[0].y,
				height: maxHeight,
				width: widthSum,
				words,
				parsedElements: new ParsedElements({
					footnoteLinks: wordStream.footnoteLinks,
					footnotes: wordStream.footnotes,
					containLinks: wordStream.containLinks,
					formattedWords: wordStream.formattedWords
				})
			});
		}
	};
	var WordDetectionStream = class extends StashingStream {
		constructor(fontToFormats) {
			super();
			this.fontToFormats = fontToFormats;
			this.footnoteLinks = [];
			this.footnotes = [];
			this.formattedWords = 0;
			this.containLinks = false;
			this.stashedNumber = false;
		}
		shouldStash(item) {
			if (!this.firstY) this.firstY = item.y;
			this.currentItem = item;
			return true;
		}
		onPushOnStash(item) {
			this.stashedNumber = isNumber(item.text.trim());
		}
		doMatchesStash(lastItem, item) {
			if (this.fontToFormats.get(lastItem.font) !== this.fontToFormats.get(item.font)) return false;
			const itemIsANumber = isNumber(item.text.trim());
			return this.stashedNumber === itemIsANumber;
		}
		doFlushStash(stash, results) {
			if (this.stashedNumber) {
				const joinedNumber = stash.map((item) => item.text).join("").trim();
				if (joinedNumber === "") this.copyStashItemsAsText(stash, results);
				else if (stash[0].y > this.firstY) {
					results.push(new Word({
						string: `${joinedNumber}`,
						type: WordType.FOOTNOTE_LINK
					}));
					this.footnoteLinks.push(parseInt(joinedNumber));
				} else if (this.currentItem && this.currentItem.y < stash[0].y) {
					results.push(new Word({
						string: `${joinedNumber}`,
						type: WordType.FOOTNOTE
					}));
					this.footnotes.push(joinedNumber);
				} else this.copyStashItemsAsText(stash, results);
			} else this.copyStashItemsAsText(stash, results);
		}
		copyStashItemsAsText(stash, results) {
			const format = this.fontToFormats.get(stash[0].font);
			results.push(...this.itemsToWords(stash, format));
		}
		itemsToWords(items, formatName) {
			const words = combineText(items).split(" ");
			const format = formatName ? WordFormat.enumValueOf(formatName) : null;
			return words.filter((w) => w.trim().length > 0).map((word) => {
				var type = null;
				if (word.startsWith("http:")) {
					this.containLinks = true;
					type = WordType.LINK;
				} else if (word.startsWith("www.")) {
					this.containLinks = true;
					word = `http://${word}`;
					type = WordType.LINK;
				}
				if (format) this.formattedWords++;
				return new Word({
					string: word,
					type,
					format
				});
			});
		}
	};
	function combineText(textItems) {
		var text = "";
		var lastItem;
		textItems.forEach((textItem) => {
			var textToAdd = textItem.text;
			if (!text.endsWith(" ") && !textToAdd.startsWith(" ")) {
				if (lastItem) {
					const xDistance = textItem.x - lastItem.x - lastItem.width;
					if (xDistance > 15) text += "   ";
					else if (xDistance > 5) text += " ";
				} else if (isListItemCharacter(textItem.text)) textToAdd += " ";
			}
			text += textToAdd;
			lastItem = textItem;
		});
		return text;
	}
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/markdown/BlockType.js
var require_BlockType = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const { Enum } = require_enumify();
	function firstFormat(lineItem) {
		if (lineItem.words.length === 0) return null;
		return lineItem.words[0].format;
	}
	function isPunctationCharacter(string) {
		if (string.length !== 1) return false;
		return string[0] === "." || string[0] === "!" || string[0] === "?";
	}
	function linesToText(lineItems, disableInlineFormats) {
		var text = "";
		var openFormat;
		const closeFormat = () => {
			text += openFormat.endSymbol;
			openFormat = null;
		};
		lineItems.forEach((line, lineIndex) => {
			line.words.forEach((word, i) => {
				const wordType = word.type;
				const wordFormat = word.format;
				if (openFormat && (!wordFormat || wordFormat !== openFormat)) closeFormat();
				if (i > 0 && !(wordType && wordType.attachWithoutWhitespace) && !isPunctationCharacter(word.string)) text += " ";
				if (wordFormat && !openFormat && !disableInlineFormats) {
					openFormat = wordFormat;
					text += openFormat.startSymbol;
				}
				if (wordType && (!disableInlineFormats || wordType.plainTextFormat)) text += wordType.toText(word.string);
				else text += word.string;
			});
			if (openFormat && (lineIndex === lineItems.length - 1 || firstFormat(lineItems[lineIndex + 1]) !== openFormat)) closeFormat();
			text += "\n";
		});
		return text;
	}
	var BlockType = class extends Enum {};
	module.exports = BlockType;
	BlockType.initEnum({
		H1: {
			headline: true,
			headlineLevel: 1,
			toText(block) {
				return "# " + linesToText(block.items, true);
			}
		},
		H2: {
			headline: true,
			headlineLevel: 2,
			toText(block) {
				return "## " + linesToText(block.items, true);
			}
		},
		H3: {
			headline: true,
			headlineLevel: 3,
			toText(block) {
				return "### " + linesToText(block.items, true);
			}
		},
		H4: {
			headline: true,
			headlineLevel: 4,
			toText(block) {
				return "#### " + linesToText(block.items, true);
			}
		},
		H5: {
			headline: true,
			headlineLevel: 5,
			toText(block) {
				return "##### " + linesToText(block.items, true);
			}
		},
		H6: {
			headline: true,
			headlineLevel: 6,
			toText(block) {
				return "###### " + linesToText(block.items, true);
			}
		},
		TOC: {
			mergeToBlock: true,
			toText(block) {
				return linesToText(block.items, true);
			}
		},
		FOOTNOTES: {
			mergeToBlock: true,
			mergeFollowingNonTypedItems: true,
			toText(block) {
				return linesToText(block.items, false);
			}
		},
		CODE: {
			mergeToBlock: true,
			toText(block) {
				return "```\n" + linesToText(block.items, true) + "```";
			}
		},
		LIST: {
			mergeToBlock: false,
			mergeFollowingNonTypedItemsWithSmallDistance: true,
			toText(block) {
				return linesToText(block.items, false);
			}
		},
		PARAGRAPH: { toText(block) {
			return linesToText(block.items, false);
		} }
	});
	module.exports.isHeadline = function isHeadline(type) {
		return type && type.name.length === 2 && type.name[0] === "H";
	};
	module.exports.blockToText = function blockToText(block) {
		if (!block.type) return linesToText(block.items, false);
		return block.type.toText(block);
	};
	module.exports.headlineByLevel = function headlineByLevel(level) {
		if (level === 1) return BlockType.H1;
		else if (level === 2) return BlockType.H2;
		else if (level === 3) return BlockType.H3;
		else if (level === 4) return BlockType.H4;
		else if (level === 5) return BlockType.H5;
		else if (level === 6) return BlockType.H6;
		else {
			console.warn("Unsupported headline level: " + level + " (supported are 1-6), defaulting to level 6");
			return BlockType.H6;
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/line-item/CompactLines.js
var require_CompactLines = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const ToLineItemTransformation = require_ToLineItemTransformation();
	const ParseResult = require_ParseResult();
	const LineItem = require_LineItem();
	const TextItemLineGrouper = require_TextItemLineGrouper();
	const LineConverter = require_LineConverter();
	const BlockType = require_BlockType();
	const { REMOVED_ANNOTATION, ADDED_ANNOTATION } = require_Annotation();
	module.exports = class CompactLines extends ToLineItemTransformation {
		constructor() {
			super("Compact To Lines");
		}
		transform(parseResult) {
			const { mostUsedDistance, fontToFormats } = parseResult.globals;
			const foundFootnotes = [];
			const foundFootnoteLinks = [];
			var linkCount = 0;
			var formattedWords = 0;
			const lineGrouper = new TextItemLineGrouper({ mostUsedDistance });
			const lineCompactor = new LineConverter(fontToFormats);
			parseResult.pages.forEach((page) => {
				if (page.items.length > 0) {
					const lineItems = [];
					lineGrouper.group(page.items).forEach((lineTextItems) => {
						const lineItem = lineCompactor.compact(lineTextItems);
						if (lineTextItems.length > 1) {
							lineItem.annotation = ADDED_ANNOTATION;
							lineTextItems.forEach((item) => {
								item.annotation = REMOVED_ANNOTATION;
								lineItems.push(new LineItem({ ...item }));
							});
						}
						if (lineItem.words.length === 0) lineItem.annotation = REMOVED_ANNOTATION;
						lineItems.push(lineItem);
						if (lineItem.parsedElements.formattedWords) formattedWords += lineItem.parsedElements.formattedWords;
						if (lineItem.parsedElements.containLinks > 0) linkCount++;
						if (lineItem.parsedElements.footnoteLinks.length > 0) {
							const footnoteLinks = lineItem.parsedElements.footnoteLinks.map((footnoteLink) => ({
								footnoteLink,
								page: page.index + 1
							}));
							foundFootnoteLinks.push.apply(foundFootnoteLinks, footnoteLinks);
						}
						if (lineItem.parsedElements.footnotes.length > 0) {
							lineItem.type = BlockType.FOOTNOTES;
							const footnotes = lineItem.parsedElements.footnotes.map((footnote) => ({
								footnote,
								page: page.index + 1
							}));
							foundFootnotes.push.apply(foundFootnotes, footnotes);
						}
					});
					page.items = lineItems;
				}
			});
			return new ParseResult({
				...parseResult,
				messages: [
					"Detected " + formattedWords + " formatted words",
					"Found " + linkCount + " links",
					"Detected " + foundFootnoteLinks.length + " footnotes links",
					"Detected " + foundFootnotes.length + " footnotes"
				]
			});
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/line-item/RemoveRepetitiveElements.js
var require_RemoveRepetitiveElements = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const ToLineItemTransformation = require_ToLineItemTransformation();
	const ParseResult = require_ParseResult();
	const { REMOVED_ANNOTATION } = require_Annotation();
	const { isDigit } = require_string_functions();
	function hashCodeIgnoringSpacesAndNumbers(string) {
		var hash = 0;
		if (string.trim().length === 0) return hash;
		for (var i = 0; i < string.length; i++) {
			const charCode = string.charCodeAt(i);
			if (!isDigit(charCode) && charCode !== 32 && charCode !== 160) {
				hash = (hash << 5) - hash + charCode;
				hash |= 0;
			}
		}
		return hash;
	}
	module.exports = class RemoveRepetitiveElements extends ToLineItemTransformation {
		constructor() {
			super("Remove Repetitive Elements");
		}
		transform(parseResult) {
			const pageStore = [];
			const minLineHashRepetitions = {};
			const maxLineHashRepetitions = {};
			parseResult.pages.forEach((page) => {
				const minMaxItems = page.items.reduce((itemStore, item) => {
					if (item.y < itemStore.minY) {
						itemStore.minElements = [item];
						itemStore.minY = item.y;
					} else if (item.y === itemStore.minY) itemStore.minElements.push(item);
					if (item.y > itemStore.maxY) {
						itemStore.maxElements = [item];
						itemStore.maxY = item.y;
					} else if (item.y === itemStore.maxY) itemStore.maxElements.push(item);
					return itemStore;
				}, {
					minY: 999,
					maxY: 0,
					minElements: [],
					maxElements: []
				});
				const minLineHash = hashCodeIgnoringSpacesAndNumbers(minMaxItems.minElements.reduce((combinedString, item) => combinedString + item.text().toUpperCase(), ""));
				const maxLineHash = hashCodeIgnoringSpacesAndNumbers(minMaxItems.maxElements.reduce((combinedString, item) => combinedString + item.text().toUpperCase(), ""));
				pageStore.push({
					minElements: minMaxItems.minElements,
					maxElements: minMaxItems.maxElements,
					minLineHash,
					maxLineHash
				});
				minLineHashRepetitions[minLineHash] = minLineHashRepetitions[minLineHash] ? minLineHashRepetitions[minLineHash] + 1 : 1;
				maxLineHashRepetitions[maxLineHash] = maxLineHashRepetitions[maxLineHash] ? maxLineHashRepetitions[maxLineHash] + 1 : 1;
			});
			var removedHeader = 0;
			var removedFooter = 0;
			parseResult.pages.forEach((page, i) => {
				if (minLineHashRepetitions[pageStore[i].minLineHash] >= Math.max(3, parseResult.pages.length * 2 / 3)) {
					pageStore[i].minElements.forEach((item) => {
						item.annotation = REMOVED_ANNOTATION;
					});
					removedFooter++;
				}
				if (maxLineHashRepetitions[pageStore[i].maxLineHash] >= Math.max(3, parseResult.pages.length * 2 / 3)) {
					pageStore[i].maxElements.forEach((item) => {
						item.annotation = REMOVED_ANNOTATION;
					});
					removedHeader++;
				}
			});
			return new ParseResult({
				...parseResult,
				messages: ["Removed Header: " + removedHeader, "Removed Footers: " + removedFooter]
			});
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/line-item/VerticalToHorizontal.js
var require_VerticalToHorizontal = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const ToLineItemTransformation = require_ToLineItemTransformation();
	const ParseResult = require_ParseResult();
	const LineItem = require_LineItem();
	const StashingStream = require_StashingStream();
	const { REMOVED_ANNOTATION, ADDED_ANNOTATION } = require_Annotation();
	module.exports = class VerticalToHorizontal extends ToLineItemTransformation {
		constructor() {
			super("Vertical to Horizontal Text");
		}
		transform(parseResult) {
			var foundVerticals = 0;
			parseResult.pages.forEach((page) => {
				const stream = new VerticalsStream();
				stream.consumeAll(page.items);
				page.items = stream.complete();
				foundVerticals += stream.foundVerticals;
			});
			return new ParseResult({
				...parseResult,
				messages: ["Converted " + foundVerticals + " verticals"]
			});
		}
	};
	var VerticalsStream = class extends StashingStream {
		constructor() {
			super();
			this.foundVerticals = 0;
		}
		shouldStash(item) {
			return item.words.length === 1 && item.words[0].string.length === 1;
		}
		doMatchesStash(lastItem, item) {
			return lastItem.y - item.y > 5 && lastItem.words[0].type === item.words[0].type;
		}
		doFlushStash(stash, results) {
			if (stash.length > 5) {
				var combinedWords = [];
				var minX = 999;
				var maxY = 0;
				var sumWidth = 0;
				var maxHeight = 0;
				stash.forEach((oneCharacterLine) => {
					oneCharacterLine.annotation = REMOVED_ANNOTATION;
					results.push(oneCharacterLine);
					combinedWords.push(oneCharacterLine.words[0]);
					minX = Math.min(minX, oneCharacterLine.x);
					maxY = Math.max(maxY, oneCharacterLine.y);
					sumWidth += oneCharacterLine.width;
					maxHeight = Math.max(maxHeight, oneCharacterLine.height);
				});
				results.push(new LineItem({
					...stash[0],
					x: minX,
					y: maxY,
					width: sumWidth,
					height: maxHeight,
					words: combinedWords,
					annotation: ADDED_ANNOTATION
				}));
				this.foundVerticals++;
			} else results.push(...stash);
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/HeadlineFinder.js
var require_HeadlineFinder = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const { normalizedCharCodeArray } = require_string_functions();
	module.exports = class HeadlineFinder {
		constructor(options) {
			this.headlineCharCodes = normalizedCharCodeArray(options.headline);
			this.stackedLineItems = [];
			this.stackedChars = 0;
		}
		consume(lineItem) {
			const normalizedCharCodes = normalizedCharCodeArray(lineItem.text());
			if (this.matchAll(normalizedCharCodes)) {
				this.stackedLineItems.push(lineItem);
				this.stackedChars += normalizedCharCodes.length;
				if (this.stackedChars === this.headlineCharCodes.length) return this.stackedLineItems;
			} else if (this.stackedChars > 0) {
				this.stackedChars = 0;
				this.stackedLineItems = [];
				this.consume(lineItem);
			}
			return null;
		}
		matchAll(normalizedCharCodes) {
			for (var i = 0; i < normalizedCharCodes.length; i++) {
				const headlineChar = this.headlineCharCodes[this.stackedChars + i];
				if (normalizedCharCodes[i] !== headlineChar) return false;
			}
			return true;
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/line-item/DetectTOC.js
var require_DetectTOC = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const ToLineItemTransformation = require_ToLineItemTransformation();
	const ParseResult = require_ParseResult();
	const LineItem = require_LineItem();
	const Word = require_Word();
	const HeadlineFinder = require_HeadlineFinder();
	const { REMOVED_ANNOTATION, ADDED_ANNOTATION } = require_Annotation();
	const BlockType = require_BlockType();
	const { headlineByLevel } = require_BlockType();
	const { isDigit, isNumber, wordMatch, hasOnly } = require_string_functions();
	module.exports = class DetectTOC extends ToLineItemTransformation {
		constructor() {
			super("Detect TOC");
		}
		transform(parseResult) {
			const tocPages = [];
			const maxPagesToEvaluate = Math.min(20, parseResult.pages.length);
			const linkLeveler = new LinkLeveler();
			var tocLinks = [];
			var lastTocPage;
			var headlineItem;
			parseResult.pages.slice(0, maxPagesToEvaluate).forEach((page) => {
				var lineItemsWithDigits = 0;
				const unknownLines = /* @__PURE__ */ new Set();
				const pageTocLinks = [];
				var lastWordsWithoutNumber;
				var lastLine;
				page.items.filter((line) => line.words.includes((word) => hasOnly(word.string, "."))).forEach((line) => {
					var words = line.words.filter((word) => !hasOnly(word.string, "."));
					const digits = [];
					while (words.length > 0 && isNumber(words[words.length - 1].string)) {
						const lastWord = words.pop();
						digits.unshift(lastWord.string);
					}
					if (digits.length === 0 && words.length > 0) {
						const lastWord = words[words.length - 1];
						while (isDigit(lastWord.string.charCodeAt(lastWord.string.length - 1))) {
							digits.unshift(lastWord.string.charAt(lastWord.string.length - 1));
							lastWord.string = lastWord.string.substring(0, lastWord.string.length - 1);
						}
					}
					var endsWithDigit = digits.length > 0;
					if (endsWithDigit) {
						endsWithDigit = true;
						if (lastWordsWithoutNumber) {
							words.push(...lastWordsWithoutNumber);
							lastWordsWithoutNumber = null;
						}
						pageTocLinks.push(new TocLink({
							pageNumber: parseInt(digits.join("")),
							lineItem: new LineItem({
								...line,
								words
							})
						}));
						lineItemsWithDigits++;
					} else if (!headlineItem) headlineItem = line;
					else {
						if (lastWordsWithoutNumber) unknownLines.add(lastLine);
						lastWordsWithoutNumber = words;
						lastLine = line;
					}
				});
				if (lineItemsWithDigits * 100 / page.items.length > 75) {
					tocPages.push(page.index + 1);
					lastTocPage = page;
					linkLeveler.levelPageItems(pageTocLinks);
					tocLinks.push(...pageTocLinks);
					const newBlocks = [];
					page.items.forEach((line) => {
						if (!unknownLines.has(line)) line.annotation = REMOVED_ANNOTATION;
						newBlocks.push(line);
						if (line === headlineItem) newBlocks.push(new LineItem({
							...line,
							type: BlockType.H2,
							annotation: ADDED_ANNOTATION
						}));
					});
					page.items = newBlocks;
				} else headlineItem = null;
			});
			var foundHeadlines = tocLinks.length;
			const notFoundHeadlines = [];
			const foundBySize = [];
			const headlineTypeToHeightRange = {};
			if (tocPages.length > 0) {
				tocLinks.forEach((tocLink) => {
					lastTocPage.items.push(new LineItem({
						words: [new Word({ string: " ".repeat(tocLink.level * 3) + "-" })].concat(tocLink.lineItem.words),
						type: BlockType.TOC,
						annotation: ADDED_ANNOTATION
					}));
				});
				const pageMapping = detectPageMappingNumber(parseResult.pages.filter((page) => page.index > lastTocPage.index), tocLinks);
				tocLinks.forEach((tocLink) => {
					var linkedPage = parseResult.pages[tocLink.pageNumber + pageMapping];
					var foundHealineItems;
					if (linkedPage) {
						foundHealineItems = findHeadlineItems(linkedPage, tocLink.lineItem.text());
						if (!foundHealineItems) {
							linkedPage = parseResult.pages[tocLink.pageNumber + pageMapping + 1];
							if (linkedPage) foundHealineItems = findHeadlineItems(linkedPage, tocLink.lineItem.text());
						}
					}
					if (foundHealineItems) addHeadlineItems(linkedPage, tocLink, foundHealineItems, headlineTypeToHeightRange);
					else notFoundHeadlines.push(tocLink);
				});
				var fromPage = lastTocPage.index + 2;
				var lastNotFound = [];
				const rollupLastNotFound = (currentPageNumber) => {
					if (lastNotFound.length > 0) {
						lastNotFound.forEach((notFoundTocLink) => {
							const headlineType = headlineByLevel(notFoundTocLink.level + 2);
							const heightRange = headlineTypeToHeightRange[headlineType.name];
							if (heightRange) {
								const [pageIndex, lineIndex] = findPageAndLineFromHeadline(parseResult.pages, notFoundTocLink, heightRange, fromPage, currentPageNumber);
								if (lineIndex > -1) {
									const page = parseResult.pages[pageIndex];
									page.items[lineIndex].annotation = REMOVED_ANNOTATION;
									page.items.splice(lineIndex + 1, 0, new LineItem({
										...notFoundTocLink.lineItem,
										type: headlineType,
										annotation: ADDED_ANNOTATION
									}));
									foundBySize.push(notFoundTocLink);
								}
							}
						});
						lastNotFound = [];
					}
				};
				if (notFoundHeadlines.length > 0) {
					tocLinks.forEach((tocLink) => {
						if (notFoundHeadlines.includes(tocLink)) lastNotFound.push(tocLink);
						else {
							rollupLastNotFound(tocLink.pageNumber);
							fromPage = tocLink.pageNumber;
						}
					});
					if (lastNotFound.length > 0) rollupLastNotFound(parseResult.pages.length);
				}
			}
			const messages = [];
			messages.push("Detected " + tocPages.length + " table of content pages");
			if (tocPages.length > 0) {
				messages.push("TOC headline heights: " + JSON.stringify(headlineTypeToHeightRange));
				messages.push("Found TOC headlines: " + (foundHeadlines - notFoundHeadlines.length + foundBySize.length) + "/" + foundHeadlines);
			}
			if (notFoundHeadlines.length > 0) {
				messages.push("Found TOC headlines (by size): " + foundBySize.map((tocLink) => tocLink.lineItem.text()));
				messages.push("Missing TOC headlines: " + notFoundHeadlines.filter((fTocLink) => !foundBySize.includes(fTocLink)).map((tocLink) => tocLink.lineItem.text() + "=>" + tocLink.pageNumber));
			}
			return new ParseResult({
				...parseResult,
				globals: {
					...parseResult.globals,
					tocPages,
					headlineTypeToHeightRange
				},
				messages
			});
		}
	};
	function detectPageMappingNumber(pages, tocLinks) {
		for (var tocLink of tocLinks) {
			const page = findPageWithHeadline(pages, tocLink.lineItem.text());
			if (page) return page.index - tocLink.pageNumber;
		}
		return null;
	}
	function findPageWithHeadline(pages, headline) {
		for (var page of pages) if (findHeadlineItems(page, headline)) return page;
		return null;
	}
	function findHeadlineItems(page, headline) {
		const headlineFinder = new HeadlineFinder({ headline });
		var lineIndex = 0;
		for (var line of page.items) {
			const headlineItems = headlineFinder.consume(line);
			if (headlineItems) return {
				lineIndex,
				headlineItems
			};
			lineIndex++;
		}
		return null;
	}
	function addHeadlineItems(page, tocLink, foundItems, headlineTypeToHeightRange) {
		foundItems.headlineItems.forEach((item) => item.annotation = REMOVED_ANNOTATION);
		const headlineType = headlineByLevel(tocLink.level + 2);
		const headlineHeight = foundItems.headlineItems.reduce((max, item) => Math.max(max, item.height), 0);
		page.items.splice(foundItems.lineIndex + 1, 0, new LineItem({
			...foundItems.headlineItems[0],
			words: tocLink.lineItem.words,
			height: headlineHeight,
			type: headlineType,
			annotation: ADDED_ANNOTATION
		}));
		var range = headlineTypeToHeightRange[headlineType.name];
		if (range) {
			range.min = Math.min(range.min, headlineHeight);
			range.max = Math.max(range.max, headlineHeight);
		} else {
			range = {
				min: headlineHeight,
				max: headlineHeight
			};
			headlineTypeToHeightRange[headlineType.name] = range;
		}
	}
	function findPageAndLineFromHeadline(pages, tocLink, heightRange, fromPage, toPage) {
		const linkText = tocLink.lineItem.text().toUpperCase();
		for (var i = fromPage; i <= toPage; i++) {
			const page = pages[i - 1];
			if (page) {
				const lineIndex = page.items.findIndex((line) => {
					if (!line.type && !line.annotation && line.height >= heightRange.min && line.height <= heightRange.max) return wordMatch(linkText, line.text()) >= .5;
					return false;
				});
				if (lineIndex > -1) return [i - 1, lineIndex];
			}
		}
		return [-1, -1];
	}
	var LinkLeveler = class {
		constructor() {
			this.levelByMethod = null;
			this.uniqueFonts = [];
		}
		levelPageItems(tocLinks) {
			if (!this.levelByMethod) {
				if (this.calculateUniqueX(tocLinks).length > 1) this.levelByMethod = this.levelByXDiff;
				else {
					const uniqueFonts = this.calculateUniqueFonts(tocLinks);
					if (uniqueFonts.length > 1) {
						this.uniqueFonts = uniqueFonts;
						this.levelByMethod = this.levelByFont;
					} else this.levelByMethod = this.levelToZero;
				}
			}
			this.levelByMethod(tocLinks);
		}
		levelByXDiff(tocLinks) {
			const uniqueX = this.calculateUniqueX(tocLinks);
			tocLinks.forEach((link) => {
				link.level = uniqueX.indexOf(link.lineItem.x);
			});
		}
		levelByFont(tocLinks) {
			tocLinks.forEach((link) => {
				link.level = this.uniqueFonts.indexOf(link.lineItem.font);
			});
		}
		levelToZero(tocLinks) {
			tocLinks.forEach((link) => {
				link.level = 0;
			});
		}
		calculateUniqueX(tocLinks) {
			var uniqueX = tocLinks.reduce(function(uniquesArray, link) {
				if (uniquesArray.indexOf(link.lineItem.x) < 0) uniquesArray.push(link.lineItem.x);
				return uniquesArray;
			}, []);
			uniqueX.sort((a, b) => {
				return a - b;
			});
			return uniqueX;
		}
		calculateUniqueFonts(tocLinks) {
			return tocLinks.reduce(function(uniquesArray, link) {
				if (uniquesArray.indexOf(link.lineItem.font) < 0) uniquesArray.push(link.lineItem.font);
				return uniquesArray;
			}, []);
		}
	};
	var TocLink = class {
		constructor(options) {
			this.lineItem = options.lineItem;
			this.pageNumber = options.pageNumber;
			this.level = 0;
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/line-item/DetectListItems.js
var require_DetectListItems = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const ToLineItemTransformation = require_ToLineItemTransformation();
	const ParseResult = require_ParseResult();
	const LineItem = require_LineItem();
	const Word = require_Word();
	const { REMOVED_ANNOTATION, ADDED_ANNOTATION, DETECTED_ANNOTATION } = require_Annotation();
	const BlockType = require_BlockType();
	const { isListItemCharacter, isNumberedListItem } = require_string_functions();
	module.exports = class DetectListItems extends ToLineItemTransformation {
		constructor() {
			super("Detect List Items");
		}
		transform(parseResult) {
			var foundListItems = 0;
			var foundNumberedItems = 0;
			parseResult.pages.forEach((page) => {
				const newItems = [];
				page.items.forEach((item) => {
					newItems.push(item);
					if (!item.type) {
						var text = item.text();
						if (isListItemCharacter(item.words[0].string)) {
							foundListItems++;
							if (item.words[0].string === "-") {
								item.annotation = DETECTED_ANNOTATION;
								item.type = BlockType.LIST;
							} else {
								item.annotation = REMOVED_ANNOTATION;
								const newWords = item.words.map((word) => new Word({ ...word }));
								newWords[0].string = "-";
								newItems.push(new LineItem({
									...item,
									words: newWords,
									annotation: ADDED_ANNOTATION,
									type: BlockType.LIST
								}));
							}
						} else if (isNumberedListItem(text)) {
							foundNumberedItems++;
							item.annotation = DETECTED_ANNOTATION;
							item.type = BlockType.LIST;
						}
					}
				});
				page.items = newItems;
			});
			return new ParseResult({
				...parseResult,
				messages: ["Detected " + foundListItems + " plain list items.", "Detected " + foundNumberedItems + " numbered list items."]
			});
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/line-item/DetectHeaders.js
var require_DetectHeaders = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const ToLineItemTransformation = require_ToLineItemTransformation();
	const ParseResult = require_ParseResult();
	const { DETECTED_ANNOTATION } = require_Annotation();
	const BlockType = require_BlockType();
	const { headlineByLevel } = require_BlockType();
	const { isListItem } = require_string_functions();
	module.exports = class DetectHeaders extends ToLineItemTransformation {
		constructor() {
			super("Detect Headers");
		}
		transform(parseResult) {
			const { tocPages, headlineTypeToHeightRange, mostUsedHeight, mostUsedDistance, mostUsedFont, maxHeight } = parseResult.globals;
			const hasToc = tocPages.length > 0;
			var detectedHeaders = 0;
			const pagesWithMaxHeight = findPagesWithMaxHeight(parseResult.pages, maxHeight);
			const min2ndLevelHeaderHeigthOnMaxPage = mostUsedHeight + (maxHeight - mostUsedHeight) / 4;
			pagesWithMaxHeight.forEach((titlePage) => {
				titlePage.items.forEach((item) => {
					const height = item.height;
					if (!item.type && height > min2ndLevelHeaderHeigthOnMaxPage) {
						if (height === maxHeight) item.type = BlockType.H1;
						else item.type = BlockType.H2;
						item.annotation = DETECTED_ANNOTATION;
						detectedHeaders++;
					}
				});
			});
			if (hasToc) Object.keys(headlineTypeToHeightRange).forEach((headlineType) => {
				var range = headlineTypeToHeightRange[headlineType];
				if (range.max > mostUsedHeight) parseResult.pages.forEach((page) => {
					page.items.forEach((item) => {
						if (!item.type && item.height === range.max) {
							item.annotation = DETECTED_ANNOTATION;
							item.type = BlockType.enumValueOf(headlineType);
							detectedHeaders++;
						}
					});
				});
			});
			else {
				const heights = [];
				var lastHeight;
				parseResult.pages.forEach((page) => {
					page.items.forEach((item) => {
						if (!item.type && item.height > mostUsedHeight && !isListItem(item.text())) {
							if (!heights.includes(item.height) && (!lastHeight || lastHeight > item.height)) heights.push(item.height);
						}
					});
				});
				heights.sort((a, b) => b - a);
				heights.forEach((height, i) => {
					if (i + 2 <= 6) {
						const headlineType = headlineByLevel(2 + i);
						parseResult.pages.forEach((page) => {
							page.items.forEach((item) => {
								if (!item.type && item.height === height && !isListItem(item.text())) {
									detectedHeaders++;
									item.annotation = DETECTED_ANNOTATION;
									item.type = headlineType;
								}
							});
						});
					}
				});
			}
			var smallesHeadlineLevel = 1;
			parseResult.pages.forEach((page) => {
				page.items.forEach((item) => {
					if (item.type && item.type.headline) smallesHeadlineLevel = Math.max(smallesHeadlineLevel, item.type.headlineLevel);
				});
			});
			if (smallesHeadlineLevel < 6) {
				const nextHeadlineType = headlineByLevel(smallesHeadlineLevel + 1);
				parseResult.pages.forEach((page) => {
					var lastItem;
					page.items.forEach((item) => {
						if (!item.type && item.height === mostUsedHeight && item.font !== mostUsedFont && (!lastItem || lastItem.y < item.y || lastItem.type && lastItem.type.headline || lastItem.y - item.y > mostUsedDistance * 2) && item.text() === item.text().toUpperCase()) {
							detectedHeaders++;
							item.annotation = DETECTED_ANNOTATION;
							item.type = nextHeadlineType;
						}
						lastItem = item;
					});
				});
			}
			return new ParseResult({
				...parseResult,
				messages: ["Detected " + detectedHeaders + " headlines."]
			});
		}
	};
	function findPagesWithMaxHeight(pages, maxHeight) {
		const maxHeaderPagesSet = /* @__PURE__ */ new Set();
		pages.forEach((page) => {
			page.items.forEach((item) => {
				if (!item.type && item.height === maxHeight) maxHeaderPagesSet.add(page);
			});
		});
		return maxHeaderPagesSet;
	}
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/LineItemBlock.js
var require_LineItemBlock = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const PageItem = require_PageItem();
	const LineItem = require_LineItem();
	module.exports = class LineItemBlock extends PageItem {
		constructor(options) {
			super(options);
			this.items = [];
			if (options.items) options.items.forEach((item) => this.addItem(item));
		}
		addItem(item) {
			if (this.type && item.type && this.type !== item.type) throw new Error(`Adding item of type ${item.type} to block of type ${this.type}`);
			if (!this.type) this.type = item.type;
			if (item.parsedElements) {
				if (this.parsedElements) this.parsedElements.add(item.parsedElements);
				else this.parsedElements = item.parsedElements;
			}
			const copiedItem = new LineItem({ ...item });
			copiedItem.type = null;
			this.items.push(copiedItem);
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/ToLineItemBlockTransformation.js
var require_ToLineItemBlockTransformation = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const Transformation = require_Transformation();
	const LineItemBlock = require_LineItemBlock();
	const { REMOVED_ANNOTATION } = require_Annotation();
	module.exports = class ToLineItemBlockTransformation extends Transformation {
		constructor(name) {
			super(name, LineItemBlock.name);
			if (this.constructor === ToLineItemBlockTransformation) throw new TypeError("Can not construct abstract class.");
		}
		completeTransform(parseResult) {
			parseResult.messages = [];
			parseResult.pages.forEach((page) => {
				page.items = page.items.filter((item) => !item.annotation || item.annotation !== REMOVED_ANNOTATION);
				page.items.forEach((item) => item.annotation = null);
			});
			return parseResult;
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/line-item-block/GatherBlocks.js
var require_GatherBlocks = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const ToLineItemBlockTransformation = require_ToLineItemBlockTransformation();
	const ParseResult = require_ParseResult();
	const LineItemBlock = require_LineItemBlock();
	const { DETECTED_ANNOTATION } = require_Annotation();
	const { minXFromPageItems } = require_page_item_functions();
	module.exports = class GatherBlocks extends ToLineItemBlockTransformation {
		constructor() {
			super("Gather Blocks");
		}
		transform(parseResult) {
			const { mostUsedDistance } = parseResult.globals;
			var createdBlocks = 0;
			var lineItemCount = 0;
			parseResult.pages.map((page) => {
				lineItemCount += page.items.length;
				const blocks = [];
				var stashedBlock = new LineItemBlock({});
				const flushStashedItems = () => {
					if (stashedBlock.items.length > 1) stashedBlock.annotation = DETECTED_ANNOTATION;
					blocks.push(stashedBlock);
					stashedBlock = new LineItemBlock({});
					createdBlocks++;
				};
				var minX = minXFromPageItems(page.items);
				page.items.forEach((item) => {
					if (stashedBlock.items.length > 0 && shouldFlushBlock(stashedBlock, item, minX, mostUsedDistance)) flushStashedItems();
					stashedBlock.addItem(item);
				});
				if (stashedBlock.items.length > 0) flushStashedItems();
				page.items = blocks;
			});
			return new ParseResult({
				...parseResult,
				messages: ["Gathered " + createdBlocks + " blocks out of " + lineItemCount + " line items"]
			});
		}
	};
	function shouldFlushBlock(stashedBlock, item, minX, mostUsedDistance) {
		if (stashedBlock.type && stashedBlock.type.mergeFollowingNonTypedItems && !item.type) return false;
		const lastItem = stashedBlock.items[stashedBlock.items.length - 1];
		const hasBigDistance = bigDistance(lastItem, item, minX, mostUsedDistance);
		if (stashedBlock.type && stashedBlock.type.mergeFollowingNonTypedItemsWithSmallDistance && !item.type && !hasBigDistance) return false;
		if (item.type !== stashedBlock.type) return true;
		if (item.type) return !item.type.mergeToBlock;
		else return hasBigDistance;
	}
	function bigDistance(lastItem, item, minX, mostUsedDistance) {
		const distance = lastItem.y - item.y;
		if (distance < 0 - mostUsedDistance / 2) return true;
		var allowedDisctance = mostUsedDistance + 1;
		if (lastItem.x > minX && item.x > minX) allowedDisctance = mostUsedDistance + mostUsedDistance / 2;
		if (distance > allowedDisctance) return true;
		return false;
	}
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/line-item-block/DetectCodeQuoteBlocks.js
var require_DetectCodeQuoteBlocks = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const ToLineItemBlockTransformation = require_ToLineItemBlockTransformation();
	const ParseResult = require_ParseResult();
	const { DETECTED_ANNOTATION } = require_Annotation();
	const BlockType = require_BlockType();
	const { minXFromBlocks } = require_page_item_functions();
	module.exports = class DetectCodeQuoteBlocks extends ToLineItemBlockTransformation {
		constructor() {
			super("$1");
		}
		transform(parseResult) {
			const { mostUsedHeight } = parseResult.globals;
			var foundCodeItems = 0;
			parseResult.pages.forEach((page) => {
				var minX = minXFromBlocks(page.items);
				page.items.forEach((block) => {
					if (!block.type && looksLikeCodeBlock(minX, block.items, mostUsedHeight)) {
						block.annotation = DETECTED_ANNOTATION;
						block.type = BlockType.CODE;
						foundCodeItems++;
					}
				});
			});
			return new ParseResult({
				...parseResult,
				messages: ["Detected " + foundCodeItems + " code/quote items."]
			});
		}
	};
	function looksLikeCodeBlock(minX, items, mostUsedHeight) {
		if (items.length === 0) return false;
		if (items.length === 1) return items[0].x > minX && items[0].height <= mostUsedHeight + 1;
		for (var item of items) if (item.x === minX) return false;
		return true;
	}
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/line-item-block/DetectListLevels.js
var require_DetectListLevels = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const ToLineItemBlockTransformation = require_ToLineItemBlockTransformation();
	const ParseResult = require_ParseResult();
	const Word = require_Word();
	const { MODIFIED_ANNOTATION, UNCHANGED_ANNOTATION } = require_Annotation();
	const BlockType = require_BlockType();
	module.exports = class DetectListLevels extends ToLineItemBlockTransformation {
		constructor() {
			super("Level Lists");
		}
		transform(parseResult) {
			var listBlocks = 0;
			var modifiedBlocks = 0;
			parseResult.pages.forEach((page) => {
				page.items.filter((block) => block.type === BlockType.LIST).forEach((listBlock) => {
					var lastItemX;
					var currentLevel = 0;
					const xByLevel = {};
					var modifiedBlock = false;
					listBlock.items.forEach((item) => {
						if (lastItemX && true) {
							if (item.x > lastItemX) {
								currentLevel++;
								xByLevel[item.x] = currentLevel;
							} else if (item.x < lastItemX) currentLevel = xByLevel[item.x];
						} else xByLevel[item.x] = 0;
						if (currentLevel > 0) {
							item.words = [new Word({ string: " ".repeat(currentLevel * 3) })].concat(item.words);
							modifiedBlock = true;
						}
						lastItemX = item.x;
					});
					listBlocks++;
					if (modifiedBlock) {
						modifiedBlocks++;
						listBlock.annotation = MODIFIED_ANNOTATION;
					} else listBlock.annotation = UNCHANGED_ANNOTATION;
				});
			});
			return new ParseResult({
				...parseResult,
				messages: ["Modified " + modifiedBlocks + " / " + listBlocks + " list blocks."]
			});
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/ToTextBlocks.js
var require_ToTextBlocks = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const Transformation = require_Transformation();
	const ParseResult = require_ParseResult();
	const { blockToText } = require_BlockType();
	module.exports = class ToTextBlocks extends Transformation {
		constructor() {
			super("To Text Blocks", "TextBlock");
		}
		transform(parseResult) {
			parseResult.pages.forEach((page) => {
				const textItems = [];
				page.items.forEach((block) => {
					const category = block.type ? block.type.name : "Unknown";
					textItems.push({
						category,
						text: blockToText(block)
					});
				});
				page.items = textItems;
			});
			return new ParseResult({ ...parseResult });
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/transformations/ToMarkdown.js
var require_ToMarkdown = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	const Transformation = require_Transformation();
	const ParseResult = require_ParseResult();
	module.exports = class ToMarkdown extends Transformation {
		constructor() {
			super("To Markdown", "String");
		}
		transform(parseResult) {
			parseResult.pages.forEach((page) => {
				var text = "";
				page.items.forEach((block) => {
					let concatText;
					if (block.category === "TOC") concatText = block.text;
					else {
						concatText = block.text.replace(/(\p{L})-\n(\p{Ll})/gu, "$1$2");
						concatText = concatText.replace(/(\r\n|\n|\r)/gm, " ");
					}
					concatText = concatText.replace(/ • /g, "\n• ");
					if (block.category === "CODE") concatText = concatText.split("`").join("");
					text += concatText + "\n\n";
				});
				page.items = [text];
			});
			return new ParseResult({ ...parseResult });
		}
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/util/transformations.js
var require_transformations = /* @__PURE__ */ __commonJSMin(((exports) => {
	const CalculateGlobalStats = require_CalculateGlobalStats();
	const CompactLines = require_CompactLines();
	const RemoveRepetitiveElements = require_RemoveRepetitiveElements();
	const VerticalToHorizontal = require_VerticalToHorizontal();
	const DetectTOC = require_DetectTOC();
	const DetectListItems = require_DetectListItems();
	const DetectHeaders = require_DetectHeaders();
	const GatherBlocks = require_GatherBlocks();
	const DetectCodeQuoteBlocks = require_DetectCodeQuoteBlocks();
	const DetectListLevels = require_DetectListLevels();
	const ToTextBlocks = require_ToTextBlocks();
	const ToMarkdown = require_ToMarkdown();
	const ParseResult = require_ParseResult();
	exports.makeTransformations = (fontMap) => [
		new CalculateGlobalStats(fontMap),
		new CompactLines(),
		new RemoveRepetitiveElements(),
		new VerticalToHorizontal(),
		new DetectTOC(),
		new DetectHeaders(),
		new DetectListItems(),
		new GatherBlocks(),
		new DetectCodeQuoteBlocks(),
		new DetectListLevels(),
		new ToTextBlocks(),
		new ToMarkdown()
	];
	exports.transform = (pages, transformations) => {
		var parseResult = new ParseResult({ pages });
		let lastTransformation;
		transformations.forEach((transformation) => {
			if (lastTransformation) parseResult = lastTransformation.completeTransform(parseResult);
			parseResult = transformation.transform(parseResult);
			lastTransformation = transformation;
		});
		return parseResult;
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/util/page-number-functions.js
var require_page_number_functions = /* @__PURE__ */ __commonJSMin(((exports) => {
	const { removeLeadingWhitespaces, removeTrailingWhitespaces, isNumber } = require_string_functions();
	/**
	* Returns an index number for start/end of search
	*
	* @param {number} numerator - arbitrary number to search
	* @param {number} denominator - arbitrary number to search
	* @param {number} length - length of textContent.items array
	*
	* @returns {number} A range of where to loop and search
	*/
	const searchRange = (numerator, denominator, length) => {
		return Math.floor(numerator / denominator * length);
	};
	/**
	* Mutates and returns an object that contains key pair value of pageIndex : pageNum
	*
	* @param {array} range
	* @param {object} pageIndexNumMap object
	* @param {number} pageIndex - index of the page
	*
	* @returns {object} pageIndexNumMap object
	*/
	const searchArea = (range, pageIndexNumMap, pageIndex) => {
		for (const { str } of range) {
			const trimLeadingWhitespaces = removeLeadingWhitespaces(str);
			const trimWhitespaces = removeTrailingWhitespaces(trimLeadingWhitespaces);
			if (isNumber(trimWhitespaces)) {
				if (!pageIndexNumMap[pageIndex]) pageIndexNumMap[pageIndex] = [];
				pageIndexNumMap[pageIndex].push(Number(trimWhitespaces));
			}
		}
		return pageIndexNumMap;
	};
	/**
	* Searches both top and bottom area and returns an object
	*
	* @param {object} pageIndexNumMap object
	* @param {number} pageIndex - index of the page
	* @param {array} items - textContent.items
	*
	* @returns {object} pageIndexNumMap object
	*/
	exports.findPageNumbers = (pageIndexNumMap, pageIndex, items) => {
		const topArea = searchRange(1, 6, items.length);
		const bottomArea = searchRange(5, 6, items.length);
		const topAreaResult = searchArea(items.slice(0, topArea), pageIndexNumMap, pageIndex);
		return searchArea(items.slice(bottomArea), topAreaResult, pageIndex);
	};
	/**
	* Checks when the page number first begins and returns it
	*
	* @param {object} pageIndexNumMap object
	*
	* @returns {object} For example { pageIndex: 10, pageNum: 3 }
	*/
	exports.findFirstPage = (pageIndexNumMap) => {
		let counter = 0;
		const keys = Object.keys(pageIndexNumMap);
		if (keys.length === 0 || keys.length === 1) return;
		for (let x = 0; x < keys.length - 1; x++) {
			const firstPage = pageIndexNumMap[keys[x]];
			const secondPage = pageIndexNumMap[keys[x + 1]];
			const prevCounter = counter;
			for (let y = 0; y < firstPage.length && counter < 2; y++) for (let z = 0; z < secondPage.length && counter < 2; z++) {
				const pageDifference = keys[x + 1] - keys[x];
				if (firstPage[y] + 1 === secondPage[z]) counter++;
				else if (pageDifference > 1 && firstPage[y] + pageDifference === secondPage[z]) counter++;
			}
			let pageDetails = x > 0 ? Object.entries(pageIndexNumMap)[x - 1] : Object.entries(pageIndexNumMap)[x];
			if (prevCounter === counter) {
				counter = 0;
				pageDetails = Object.entries(pageIndexNumMap)[x];
			} else if (counter >= 2) return {
				pageIndex: Number(pageDetails[0]),
				pageNum: pageDetails[1][0]
			};
		}
	};
	/**
	* Return textContent with items that have pageNum removed
	*
	* @param {object} textContent object
	* @param {number} pageNum
	*
	* @returns {object} filteredContent - textContent without items that have pageNum
	*/
	exports.removePageNumber = (textContent, pageNum) => {
		const filteredContent = { items: [...textContent.items] };
		const topArea = searchRange(1, 6, filteredContent.items.length);
		const bottomArea = searchRange(5, 6, filteredContent.items.length);
		filteredContent.items = filteredContent.items.filter((item, index) => {
			const isAtTop = index > 0 && index < topArea;
			const isAtBottom = index > bottomArea && index < filteredContent.items.length;
			return isAtTop || isAtBottom ? Number(item.str) !== Number(pageNum) : item;
		});
		return filteredContent;
	};
}));

// ../quiver-aqg-bench/node_modules/@opendocsg/pdf2md/lib/models/Page.js
var require_Page = /* @__PURE__ */ __commonJSMin(((exports, module) => {
	module.exports = class Page {
		constructor(options) {
			this.index = options.index;
			this.items = options.items || [];
		}
	};
}));

// C:/Users/Danny B. Cantillon/.gemini/antigravity-cli/brain/dd65dcf4-3c2d-416e-b182-2dfa52db7e39/scratch/entry.mjs
var import_transformations = require_transformations();
var import_page_number_functions = require_page_number_functions();
var import_TextItem = /* @__PURE__ */ __toESM(require_TextItem(), 1);
var import_Page = /* @__PURE__ */ __toESM(require_Page(), 1);
/**
* Convert an already-open pdf.js document to per-page Markdown strings.
* @param {object} pdfDocument pdf.js PDFDocumentProxy (fontExtraProperties:true recommended)
* @param {object} pdfjs pdf.js module (needs Util.transform)
* @returns {Promise<string[]>} one Markdown string per page
*/
async function pdfDocumentToMarkdownPages(pdfDocument, pdfjs) {
	const pages = [...Array(pdfDocument.numPages).keys()].map((index) => new import_Page.default({ index }));
	const fonts = {
		ids: /* @__PURE__ */ new Set(),
		map: /* @__PURE__ */ new Map()
	};
	let pageIndexNumMap = {};
	let firstPage;
	for (let j = 1; j <= pdfDocument.numPages; j++) {
		const page = await pdfDocument.getPage(j);
		try {
			const textContent = await page.getTextContent();
			if (Object.keys(pageIndexNumMap).length < 10) pageIndexNumMap = (0, import_page_number_functions.findPageNumbers)(pageIndexNumMap, page.pageNumber - 1, textContent.items);
			else {
				firstPage = (0, import_page_number_functions.findFirstPage)(pageIndexNumMap);
				break;
			}
		} finally {
			try {
				page.cleanup?.(true);
			} catch {}
		}
	}
	let pageNum = firstPage ? firstPage.pageNum : 0;
	for (let j = 1; j <= pdfDocument.numPages; j++) {
		const page = await pdfDocument.getPage(j);
		try {
			await page.getOperatorList();
			const viewport = page.getViewport({ scale: 1 });
			let textContent = await page.getTextContent();
			if (firstPage && page.pageIndex >= firstPage.pageIndex) {
				textContent = (0, import_page_number_functions.removePageNumber)(textContent, pageNum);
				pageNum++;
			}
			const textItems = textContent.items.map((item) => {
				const tx = pdfjs.Util.transform(viewport.transform, item.transform);
				const fontHeight = Math.sqrt(tx[2] * tx[2] + tx[3] * tx[3]);
				const dividedHeight = item.height / fontHeight;
				return new import_TextItem.default({
					x: Math.round(item.transform[4]),
					y: Math.round(item.transform[5]),
					width: Math.round(item.width),
					height: Math.round(dividedHeight <= 1 ? item.height : dividedHeight),
					text: item.str,
					font: item.fontName
				});
			});
			pages[page.pageNumber - 1].items = textItems;
			for (const fontId of new Set(textItems.map((t) => t.font))) if (!fonts.ids.has(fontId) && fontId.startsWith("g_d")) {
				const transport = pdfDocument.transport || pdfDocument._transport;
				const font = await new Promise((resolve) => transport.commonObjs.get(fontId, resolve));
				fonts.ids.add(fontId);
				fonts.map.set(fontId, font);
			}
		} finally {
			try {
				page.cleanup?.(true);
			} catch {}
		}
	}
	return (0, import_transformations.transform)(pages, (0, import_transformations.makeTransformations)(fonts.map)).pages.map((p) => p.items.join("\n") + "\n");
}
async function pdfDocumentToMarkdown(pdfDocument, pdfjs) {
	return (await pdfDocumentToMarkdownPages(pdfDocument, pdfjs)).join("<!-- PAGE_BREAK -->\n");
}

export { pdfDocumentToMarkdown, pdfDocumentToMarkdownPages };