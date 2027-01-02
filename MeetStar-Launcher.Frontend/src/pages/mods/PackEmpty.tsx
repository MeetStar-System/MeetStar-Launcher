import Icon from '../../components/ui/Icon'
import { revealEmpty } from '../../motion'

/** 模组包与整合包共用列表空态，挂在列表内部以占满剩余高度。 */
export default function PackEmpty({ message }: { message: string }) {
  return (
    <div ref={revealEmpty} className="mods-pack-empty">
      <Icon name="package" size={52} />
      <p>{message}</p>
    </div>
  )
}
